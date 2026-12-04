import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  findProjectBlocker,
  planProjectRemoval,
  projectRemovalReadiness,
  type ProjectRemovalFailure,
} from "@t3tools/client-runtime/state/projects";
import {
  AuthOrchestrationOperateScope,
  isListedThreadLineage,
  type EnvironmentId,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import { useState } from "react";

import { useProjectGroupRemoval } from "../hooks/useProjectGroupUpdate";
import {
  ariaKeyShortcutsForCommand,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../keybindings";
import type { SidebarProjectGroupMember, SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { useServerConfigs, useThreadShellsForProjectRefs } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { useEnvironmentScopeStates } from "../state/session";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import type { CommandPaletteProjectLocation } from "./CommandPaletteProjectItems";
import { RemoveProjectDialog } from "./RemoveProjectDialog";
import {
  buildRemoveProjectRequest,
  type RemoveProjectCheckout,
  type RemoveProjectRequest,
  weakestDeletingRule,
} from "./RemoveProjectDialog.logic";
import { toastManager } from "./ui/toast";

/**
 * Confirms and runs the removal of the project a palette row stands for, every checkout of it.
 * The summary follows the threads live until Remove is pressed, then freezes, so it does not count
 * down while the server deletes them. A failure keeps the dialog open on what is left, so trying
 * again is one press. Kept out of the palette so thread updates re-render only this.
 */
export function CommandPaletteProjectRemoval(props: {
  readonly group: SidebarProjectSnapshot | null;
  readonly locations: ReadonlyMap<EnvironmentId, CommandPaletteProjectLocation>;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly onClose: () => void;
  /** Closes what covers the settings page that the dialog's link opens. */
  readonly onFollowSettingsLink: () => void;
}) {
  const { group, locations, keybindings, onClose } = props;
  const members = group?.memberProjects ?? [];
  const threads = useThreadShellsForProjectRefs(
    members.map((member) => scopeProjectRef(member.environmentId, member.id)),
  );
  const liveEnvironmentIds = useAtomValue(liveShellEnvironmentIdsAtom);
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  // A machine that hasn't connected since the app started has no session to grant or refuse yet.
  const scopeStates = useEnvironmentScopeStates(members, AuthOrchestrationOperateScope);
  const { removeProjectMembers } = useProjectGroupRemoval();
  // Set while removing: the live group shrinks as checkouts go, and the summary must not.
  const [frozen, setFrozen] = useState<RemoveProjectRequest | null>(null);
  const [failure, setFailure] = useState<ProjectRemovalFailure | null>(null);
  // Closing drops the last try's error, so the next dialog starts clean.
  if (group === null && failure !== null) setFailure(null);

  const locationOf = (member: SidebarProjectGroupMember) =>
    locations.get(member.environmentId)?.label ?? member.environmentLabel ?? "Remote";
  const machineOf = (member: SidebarProjectGroupMember) =>
    locations.get(member.environmentId)?.kind === "local" ? "this machine" : locationOf(member);
  const blocker = findProjectBlocker(
    members,
    (member) =>
      projectRemovalReadiness(
        environments.find((entry) => entry.environmentId === member.environmentId),
        scopeStates.get(member.environmentId) ?? "unknown",
        liveEnvironmentIds.has(member.environmentId),
      ),
    machineOf,
  );

  const plan = group
    ? planProjectRemoval({
        members,
        groupMemberCount: members.length,
        hasOtherMembers: false,
        displayName: group.displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
      })
    : null;
  const checkouts = members.map((member): RemoveProjectCheckout => {
    const serverConfig = serverConfigs.get(member.environmentId);
    const memberThreads = threads.filter(
      (thread) => thread.environmentId === member.environmentId && thread.projectId === member.id,
    );
    // A server that keeps a removed project's own cleanup rule applies it to the worktrees its
    // threads leave. An older one drops it with the project, and its sweeps can run before or
    // after that, so either rule may apply; the one that deletes more is the honest summary.
    const rules = serverConfig
      ? [
          resolveWorktreeCleanup(serverConfig.settings, member.id),
          ...(serverConfig.environment.capabilities.removedProjectCleanupRule
            ? []
            : [resolveWorktreeCleanup(serverConfig.settings, null)]),
        ]
      : [];
    return {
      key: `${member.environmentId}:${member.id}`,
      location: locationOf(member),
      machine: machineOf(member),
      workspaceRoot: member.workspaceRoot,
      cleanup: weakestDeletingRule(rules) ?? rules[0] ?? null,
      hasWorktrees: memberThreads.some((thread) => thread.worktreePath !== null),
      // Older threads the list loads were counted all along, as ones it doesn't hold.
      threadCount:
        memberThreads.filter((thread) => isListedThreadLineage(thread.lineage)).length +
        readUnloadedThreadCount([member], threads),
    };
  });
  const liveRequest =
    group && plan
      ? buildRemoveProjectRequest({
          name: group.displayName,
          threadCount: plan.threadCount,
          runningThreads: plan.runningThreads.map((thread) => ({
            key: `${thread.environmentId}:${thread.id}`,
            title: thread.title,
          })),
          checkouts,
        })
      : null;

  const confirm = async () => {
    if (group === null || plan === null || liveRequest === null || blocker !== null || frozen) {
      return;
    }
    setFailure(null);
    setFrozen(liveRequest);
    const removed = await removeProjectMembers(members, plan.projectThreads, {
      labelFor: machineOf,
      onFailure: setFailure,
    });
    // The summary goes live again, so after a failure it shows only what is left.
    setFrozen(null);
    if (!removed) return;
    onClose();
    toastManager.add({ type: "success", title: `Removed "${group.displayName}"` });
  };

  return (
    <RemoveProjectDialog
      request={frozen ?? liveRequest}
      blockedBy={frozen ? null : blocker}
      pending={frozen !== null}
      failure={failure}
      confirmShortcutLabel={shortcutLabelForCommand(keybindings, "project.remove")}
      confirmAriaKeyShortcuts={ariaKeyShortcutsForCommand(keybindings, "project.remove")}
      isConfirmShortcut={(event) =>
        resolveShortcutCommand(event, keybindings, {
          platform: navigator.platform,
          context: { modelPickerOpen: false },
        }) === "project.remove"
      }
      settingsLink={
        group ? { projectKey: group.projectKey, onFollow: props.onFollowSettingsLink } : null
      }
      onCancel={onClose}
      onConfirm={() => void confirm()}
    />
  );
}
