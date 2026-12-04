import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { derivePhysicalProjectKey } from "@t3tools/client-runtime/state/project-grouping";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { CircleAlertIcon, UnplugIcon } from "lucide-react";
import { Fragment, useRef, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { releaseProjectDraftUploads } from "../../lib/composerDraftUploads";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { useProjects, useThreadShells, waitForProjectRemoval } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { readUnloadedThreadCount } from "../../state/olderSettledShelf";
import { projectEnvironment } from "../../state/projects";
import { readEnvironmentScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectFavicon } from "../ProjectFavicon";
import { Alert, AlertDescription } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

export interface ProjectRemovalRequest {
  readonly group: SidebarProjectSnapshot;
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
  /** The group has members outside the picked machine or checkout, and they stay. */
  readonly hasOtherMembers: boolean;
  /** Awaited before the dialog closes, so focus lands in the view it leads to. */
  readonly onRemoved?: () => Promise<void>;
  /** Takes focus once the dialog closes and its opener is gone, usually with its project. */
  readonly focusAfterRemoval?: () => HTMLElement | null | undefined;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Labels the destructive action, here and on the buttons that open this dialog. */
export function projectRemovalLabel(
  members: ReadonlyArray<Pick<SidebarProjectGroupMember, "environmentId">>,
  isCheckout: boolean,
) {
  if (isCheckout) {
    return members.length === 1 ? "Remove checkout" : `Remove ${members.length} checkouts`;
  }
  return new Set(members.map((member) => member.environmentId)).size > 1
    ? "Remove everywhere"
    : "Remove project";
}

/** Render `removalDialog` above anything the removal unmounts, such as the project's own page. */
export function useProjectRemoval() {
  const [request, setRequest] = useState<ProjectRemovalRequest | null>(null);
  const [open, setOpen] = useState(false);
  const requestRemoval = (next: ProjectRemovalRequest) => {
    setRequest(next);
    setOpen(true);
  };
  const removalDialog = request ? (
    <ProjectRemovalDialog
      request={request}
      open={open}
      onClose={() => setOpen(false)}
      onClosed={() => setRequest(null)}
    />
  ) : null;
  return { requestRemoval, removalDialog, removalOpen: request !== null };
}

// Mounted only while a removal is pending, so idle lists do not follow every thread change.
function ProjectRemovalDialog({
  request,
  open,
  onClose,
  onClosed,
}: {
  request: ProjectRemovalRequest;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const { group, members, hasOtherMembers, onRemoved, focusAfterRemoval } = request;
  const projects = useProjects();
  const threads = useThreadShells();
  const { environments } = useEnvironments();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [removedKeys, setRemovedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [failure, setFailure] = useState<{
    readonly member: SidebarProjectGroupMember;
    readonly reason: string;
  } | null>(null);
  // Checkouts that had a delete sent. The server deletes a project's threads before the
  // project, so a checkout can lose threads without being removed, and nothing is left to cancel.
  const [touchedKeys, setTouchedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [listOverflows, setListOverflows] = useState(false);
  const remaining = members.filter((member) => !removedKeys.has(member.physicalProjectKey));
  const remainingKeys = new Set(remaining.map((member) => member.physicalProjectKey));
  // A checkout row also stands for stale duplicate registrations at its path.
  const registrations = projects.filter((project) =>
    remainingKeys.has(derivePhysicalProjectKey(project)),
  );
  const livePlan = planProjectRemoval({
    members,
    registrations,
    groupMemberCount: group.memberProjects.length,
    hasOtherMembers,
    displayName: group.displayName,
    threads,
    unloadedThreadCount: readUnloadedThreadCount(registrations, threads),
  });
  // Deleting threads moves the live counts, so the copy holds still while an attempt runs.
  const [attemptPlan, setAttemptPlan] = useState<typeof livePlan | null>(null);
  const removing = attemptPlan !== null;
  const plan = attemptPlan ?? livePlan;
  const isCheckout = plan.targetKind === "checkout";

  const environmentOf = (member: SidebarProjectGroupMember) =>
    environments.find((environment) => environment.environmentId === member.environmentId);
  const machineName = (member: SidebarProjectGroupMember) => {
    const environment = environmentOf(member);
    return environment
      ? settingsScopeEnvironmentLabel(environment, environments)
      : (member.environmentLabel ?? member.environmentId);
  };
  const offlineMachines = [
    ...new Set(
      remaining
        .filter((member) => environmentOf(member)?.connection.phase !== "connected")
        .map(machineName),
    ),
  ];
  const showMachines = environments.length > 1;
  const machineRows = showMachines && members.length > 1;
  // Only a list that scrolls needs a tab stop, so keyboard users can scroll it.
  const observeListOverflow = (list: HTMLUListElement | null) =>
    list
      ? observeResize(list, () => setListOverflows(list.scrollHeight > list.clientHeight))
      : undefined;

  const remove = async () => {
    const denied = remaining.find(
      (member) => !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
    );
    if (denied) {
      return setFailure({
        member: denied,
        reason: "This connection can no longer change projects there.",
      });
    }
    setFailure(null);
    setAttemptPlan(livePlan);
    const draftStore = useComposerDraftStore.getState();
    for (const member of remaining) {
      setTouchedKeys((current) => new Set(current).add(member.physicalProjectKey));
      for (const project of registrations.filter(
        (registration) => derivePhysicalProjectKey(registration) === member.physicalProjectKey,
      )) {
        const result = await deleteProject({
          environmentId: project.environmentId,
          input: { projectId: project.id, force: true },
        });
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          setFailure({
            member,
            reason: error instanceof Error ? error.message : "An error occurred.",
          });
          return setAttemptPlan(null);
        }
        const projectRef = scopeProjectRef(project.environmentId, project.id);
        await waitForProjectRemoval(projectRef);
        releaseProjectDraftUploads(
          projectRef,
          livePlan.projectThreads
            .filter(
              (thread) =>
                thread.environmentId === project.environmentId && thread.projectId === project.id,
            )
            .map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
        );
        const projectDraftThread = draftStore.getDraftThreadByProjectRef(projectRef);
        if (projectDraftThread) draftStore.clearDraftThread(projectDraftThread.draftId);
        draftStore.clearProjectDraftThreadId(projectRef);
      }
      setRemovedKeys((current) => new Set(current).add(member.physicalProjectKey));
    }
    const machines = [...new Set(members.map(machineName))];
    const where = machines.length === 1 ? machines[0] : `${machines.length} machines`;
    toastManager.add({
      type: "success",
      title: !isCheckout
        ? `Removed "${group.displayName}"`
        : members.length === 1
          ? `Removed "${members[0]!.title}" on ${where}`
          : `Removed ${members.length} checkouts on ${where}`,
    });
    await onRemoved?.();
    // `removing` stays on, so the closing dialog's button cannot start this again.
    onClose();
  };

  const machineCount = new Set(members.map((member) => member.environmentId)).size;
  const summary: ReadonlyArray<readonly [term: string, detail: string]> = [
    ...(!isCheckout && members.length > 1
      ? [
          [
            "Removes",
            `${members.length === 2 ? "Both checkouts" : `All ${members.length} checkouts`}${
              machineCount > 1 ? ` on ${machineCount} machines` : ""
            }`,
          ] as const,
        ]
      : []),
    [
      "Deletes",
      plan.threadCount > 0
        ? `${plural(plan.threadCount, "thread")} and any archived ones`
        : "Any archived threads",
    ],
    ...(plan.runningThreadCount > 0
      ? [["Stops", plural(plan.runningThreadCount, "running agent")] as const]
      : []),
    [
      "Keeps",
      isCheckout
        ? `Other checkouts of "${group.displayName}", files on disk and provider session history`
        : "Files on disk and provider session history",
    ],
  ];
  const targetName = (member: SidebarProjectGroupMember) =>
    `"${member.title}" on ${machineName(member)}`;
  // Touched but not removed: some of their threads can already be gone, whatever failed last.
  const incomplete = remaining.filter((member) => touchedKeys.has(member.physicalProjectKey));
  const confirmLabel = projectRemovalLabel(members, isCheckout);

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !removing) onClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClosed();
      }}
    >
      <AlertDialogPopup
        // Otherwise the target list, a tab stop while it scrolls, would take initial focus.
        initialFocus={cancelRef}
        finalFocus={() => {
          if (remaining.length > 0) return true;
          const target =
            focusAfterRemoval?.() ??
            document.querySelector<HTMLElement>('[data-settings-scope="Project scope"]');
          // Base UI restores focus without scrolling, and the target can sit out of view.
          target?.scrollIntoView({ block: "nearest" });
          return target;
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {!isCheckout
              ? `Remove "${group.displayName}"?`
              : members.length === 1
                ? "Remove this checkout?"
                : `Remove ${members.length} checkouts?`}
          </AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <div className="flex flex-col gap-2 text-left">
              {members.every((member) => member.isScratch) ? (
                <p>
                  It holds threads started without a project. It comes back the next time you start
                  a thread without one.
                </p>
              ) : null}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                {summary.map(([term, detail]) => (
                  <Fragment key={term}>
                    <dt className="font-medium text-foreground">{term}</dt>
                    <dd>{detail}</dd>
                  </Fragment>
                ))}
              </dl>
              <p>You can't undo this.</p>
            </div>
          </AlertDialogDescription>
          <div className="mt-2 flex min-h-0 flex-col gap-3 text-left">
            <ul
              ref={observeListOverflow}
              aria-label="Checkouts to remove"
              tabIndex={listOverflows ? 0 : undefined}
              className="max-h-60 min-h-0 divide-y divide-border/60 overflow-y-auto overscroll-contain rounded-lg border border-border/60 bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {members.map((member) => {
                const key = member.physicalProjectKey;
                return (
                  <li key={key} className="flex min-w-0 items-center gap-3 px-3 py-2">
                    {machineRows ? (
                      <EnvironmentMachineIcon
                        aria-hidden
                        kind={resolveEnvironmentMachineKind(
                          environmentOf(member)?.serverConfig ?? null,
                        )}
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    ) : (
                      <ProjectFavicon project={member} className="size-4 shrink-0" />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col">
                      {machineRows ? null : (
                        <span className="truncate text-sm font-medium">{member.title}</span>
                      )}
                      {/* Wraps, since its suffix can be what tells same-named machines apart. */}
                      {showMachines ? (
                        <span
                          className={cn(
                            "wrap-anywhere",
                            machineRows ? "text-sm font-medium" : "text-xs text-muted-foreground",
                          )}
                        >
                          {machineName(member)}
                        </span>
                      ) : null}
                      <span className="text-xs wrap-anywhere text-muted-foreground">
                        {member.workspaceRoot}
                      </span>
                    </span>
                    {removedKeys.has(key) ? (
                      <span className="shrink-0 text-xs text-muted-foreground">Removed</span>
                    ) : failure?.member.physicalProjectKey === key ? (
                      <span className="shrink-0 text-xs text-destructive-foreground">Failed</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {failure ? (
              <Alert variant="error">
                <CircleAlertIcon aria-hidden />
                <AlertDescription>
                  <p>
                    {members.length > 1
                      ? `Removed ${removedKeys.size} of ${members.length} checkouts. `
                      : null}
                    {`Couldn't remove ${targetName(failure.member)}: ${failure.reason}`}
                  </p>
                  {incomplete.length > 0 ? (
                    <p>
                      {`Some threads of ${new Intl.ListFormat("en").format(incomplete.map(targetName))} may already be deleted. Retry finishes the removal.`}
                    </p>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}
            {offlineMachines.length > 0 ? (
              <Alert variant="warning" role="status">
                <UnplugIcon aria-hidden />
                <AlertDescription>
                  {`Connect ${new Intl.ListFormat("en").format(offlineMachines)} to remove ${
                    removedKeys.size > 0
                      ? "the rest"
                      : !isCheckout
                        ? "this project"
                        : members.length === 1
                          ? "this checkout"
                          : "these checkouts"
                  }.`}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose
            ref={cancelRef}
            render={<Button variant="outline" disabled={removing} />}
          >
            {touchedKeys.size > 0 ? "Close" : "Cancel"}
          </AlertDialogClose>
          <Button
            variant="destructive"
            disabled={removing || offlineMachines.length > 0}
            onClick={() => void remove()}
          >
            {removing ? <Spinner /> : null}
            {removing
              ? members.length > 1
                ? `Removing ${Math.min(removedKeys.size + 1, members.length)} of ${members.length}…`
                : "Removing…"
              : failure
                ? "Retry"
                : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
