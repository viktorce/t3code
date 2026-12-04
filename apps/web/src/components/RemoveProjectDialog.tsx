import {
  listOf,
  projectBlockerText,
  projectRemovalFailureText,
  sentenceStart,
  type ProjectBlocker,
  type ProjectRemovalFailure,
} from "@t3tools/client-runtime/state/projects";
import type { WorktreeKeepWhen } from "@t3tools/contracts";
import { CircleAlertIcon, CircleStopIcon, FolderIcon, Trash2Icon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { deletesMoreWorktrees, type RemoveProjectRequest } from "./RemoveProjectDialog.logic";
import { RemovingLabel } from "./ProjectRemoveButton";
import { PROJECT_CHECKOUTS_SECTION_ID } from "./settings/settingsScope";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button, InlineButton } from "./ui/button";
import { Kbd } from "./ui/kbd";
import { Spinner } from "./ui/spinner";

const ROW_ICON_CLASS = "mt-0.5 size-4 shrink-0";

// Longer than a reflexive second click or press of whatever opened the dialog.
const CONFIRM_DELAY_MS = 500;

// The terms of the "Keep worktrees with local changes" setting.
const KEEP_WHEN_TERMS: Record<WorktreeKeepWhen, string> = {
  "any-local-files": "uncommitted changes or ignored files",
  "uncommitted-changes": "uncommitted changes",
  "tracked-changes": "edited tracked files",
};

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

interface SettingsLink {
  readonly projectKey: string;
  /** Runs as the link is followed, to close what covers the page it opens. */
  readonly onFollow: () => void;
}

/** Where single checkouts are removed; links to this project's Checkouts section there. */
function SettingsPlace(props: { readonly link: SettingsLink | null }) {
  const { link } = props;
  if (link === null) return "Settings → Projects";
  return (
    <InlineButton
      render={
        <Link
          to="/settings/projects"
          search={{ project: link.projectKey, machine: undefined }}
          hash={PROJECT_CHECKOUTS_SECTION_ID}
        />
      }
      onClick={(event) => {
        // The router follows only a plain click; on others the browser opens a tab or nothing, so
        // the dialog stays.
        const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
        if (event.button === 0 && !modified) link.onFollow();
      }}
    >
      Settings → Projects
    </InlineButton>
  );
}

function blockerMessage(blocker: ProjectBlocker, checkoutCount: number, settings: ReactNode) {
  if (blocker.reason !== "offline") return projectBlockerText(blocker, "remove this project");
  const [are, them] = blocker.machines.length === 1 ? ["isn't", "it"] : ["aren't", "them"];
  return (
    <>
      {sentenceStart(listOf(blocker.machines))} {are} connected. Connect {them} to remove{" "}
      {checkoutCount > 1 ? (
        <>every checkout, or remove single checkouts in {settings}.</>
      ) : (
        "this project."
      )}
    </>
  );
}

/**
 * Confirms removing a project, every checkout at once; the caller keeps `request` fixed while
 * `pending`. Cancel takes focus so a reflexive Enter keeps everything. Remove pauses, dimmed, for
 * half a second after opening, when a wait ends, and when what would go changes.
 */
export function RemoveProjectDialog(props: {
  readonly request: RemoveProjectRequest | null;
  readonly blockedBy: ProjectBlocker | null;
  readonly pending: boolean;
  readonly failure: ProjectRemovalFailure | null;
  readonly confirmShortcutLabel: string | null;
  readonly confirmAriaKeyShortcuts: string | undefined;
  readonly isConfirmShortcut: (event: KeyboardEvent) => boolean;
  /** This project's settings page, where single checkouts are removed; null where it can't open. */
  readonly settingsLink: SettingsLink | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { request, blockedBy } = props;
  const shown = request?.checkouts ?? [];
  const checkoutCount = shown.length;
  // The request last accepted, on opening or pressing Remove. A checkout that joins, a thread that
  // arrives, a rule that now deletes more, or a thread that starts running is called out. Changes
  // that delete less update quietly.
  const [accepted, setAccepted] = useState<RemoveProjectRequest | null>(null);
  if ((request === null) !== (accepted === null)) setAccepted(request);
  const before = new Map(accepted?.checkouts.map((checkout) => [checkout.key, checkout]));
  const joined = shown.filter((checkout) => !before.has(checkout.key));
  const deletingMore = shown.filter((checkout) => {
    const was = before.get(checkout.key);
    return was !== undefined && deletesMoreWorktrees(was.worktreeRule, checkout.worktreeRule);
  });
  const newlyRunning = (request?.runningThreads ?? []).filter(
    (thread) => !accepted?.runningThreads.some((running) => running.key === thread.key),
  );
  // Per checkout, so a thread gone from one, as when a failed try took its checkout, doesn't hide one
  // that arrived on another.
  const moreThreads = shown.reduce(
    (sum, checkout) =>
      sum + Math.max(0, checkout.threadCount - (before.get(checkout.key)?.threadCount ?? 0)),
    0,
  );
  // What Remove would take beyond what was accepted, or null while it can't run.
  const changesKey =
    request === null || blockedBy !== null
      ? null
      : JSON.stringify([joined, deletingMore, newlyRunning, moreThreads]);
  const news =
    joined.length + deletingMore.length + newlyRunning.length + moreThreads > 0 ? changesKey : null;
  // The changes that have shown for long enough to confirm.
  const [settledKey, setSettledKey] = useState<string | null>(null);
  if (changesKey === null && settledKey !== null) setSettledKey(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Remove resumes once the summary has held still
  useEffect(() => {
    if (changesKey === null) return;
    const timer = window.setTimeout(() => setSettledKey(changesKey), CONFIRM_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [changesKey]);
  const closingLineId = useId();
  const outcomeRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new error or a change in what goes must be seen when the summary scrolls
  useLayoutEffect(() => {
    if (props.failure !== null || news !== null) {
      outcomeRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [props.failure, news]);
  const scope = checkoutCount === 2 ? "both checkouts" : `all ${checkoutCount} checkouts`;
  const canConfirm = !props.pending && changesKey !== null && settledKey === changesKey;
  const worktrees = request?.worktreeDeletion ?? null;
  const folders =
    checkoutCount === 1
      ? "the project folder"
      : checkoutCount === 2
        ? "both folders"
        : `all ${checkoutCount} folders`;
  // Cancel is disabled while removing, so focus moves to the popup, which keeps swallowing the chord.
  const confirm = () => {
    if (!canConfirm) return;
    popupRef.current?.focus();
    setAccepted(request);
    props.onConfirm();
  };
  const settings = <SettingsPlace link={props.pending ? null : props.settingsLink} />;
  // While Remove waits, the line below the error says why and what to do, so the error doesn't.
  const failureText =
    props.failure &&
    projectRemovalFailureText(
      blockedBy ? { ...props.failure, cause: null, advice: null } : props.failure,
    );
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open && !props.pending) props.onCancel();
      }}
    >
      <AlertDialogPopup
        ref={popupRef}
        // A focused Cancel would show its focus ring at rest on touch screens, where Enter is moot.
        initialFocus={() =>
          window.matchMedia("(pointer: coarse)").matches ? popupRef.current : cancelRef.current
        }
        onKeyDown={(event) => {
          if (!props.isConfirmShortcut(event.nativeEvent)) return;
          // Repeats are swallowed too, or a held chord would reach the browser's own binding.
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) confirm();
        }}
      >
        {request ? (
          <>
            {/* The body is a left-aligned list, so the title stays left on phones too. */}
            <AlertDialogHeader className="text-left">
              <AlertDialogTitle>
                Remove "{request.name}" from T3{"\u00a0"}Code?
              </AlertDialogTitle>
              <AlertDialogDescription
                render={<div />}
                className="flex flex-col gap-3 text-left text-pretty"
              >
                <ul className="flex flex-col gap-3">
                  {/* Red marks what is certain to go; a muted icon marks what may not exist. */}
                  <li className="flex gap-2.5">
                    <Trash2Icon
                      aria-hidden
                      className={cn(ROW_ICON_CLASS, request.threadCount > 0 && "text-destructive")}
                    />
                    {/* Clients hold no archived threads, so the count leaves them out. */}
                    <span className="text-foreground">
                      {request.threadCount > 0
                        ? `Deletes ${plural(request.threadCount, "thread")} and any archived ones`
                        : "Deletes any archived threads"}
                    </span>
                  </li>
                  {request.runningThreads.length > 0 ? (
                    <li className="flex gap-2.5">
                      <CircleStopIcon
                        aria-hidden
                        className={cn(ROW_ICON_CLASS, "text-warning-foreground")}
                      />
                      <span className="text-foreground">
                        {/* "Unfinished" also covers a thread waiting on an approval. */}
                        {request.runningThreads.length === 1
                          ? `Stops "${request.runningThreads[0]!.title}", which hasn't finished`
                          : `Stops ${request.runningThreads.length} unfinished threads`}
                      </span>
                    </li>
                  ) : null}
                  {worktrees ? (
                    <li className="flex gap-2.5">
                      <Trash2Icon
                        aria-hidden
                        className={cn(
                          ROW_ICON_CLASS,
                          worktrees.certainty === "known" && "text-destructive",
                        )}
                      />
                      <span className="text-foreground">
                        Deletes thread worktrees
                        {worktrees.only ? ` on ${listOf(worktrees.only)}` : ""}
                        {worktrees.certainty === "possible" ? ", if any" : ""}, except ones with{" "}
                        {KEEP_WHEN_TERMS[worktrees.keepWhen]}
                      </span>
                    </li>
                  ) : null}
                  <li className="flex gap-2.5">
                    <FolderIcon aria-hidden className={ROW_ICON_CLASS} />
                    <span className="flex min-w-0 flex-col gap-1">
                      {/* "Folders" for what stays on disk, "checkouts" for the entries that go. */}
                      <span className="text-foreground">
                        {request.keptWorktrees.length === 0
                          ? `Keeps ${folders} and provider sessions on disk`
                          : // "Its" or "their" would cover a checkout whose rule isn't known.
                            worktrees ||
                              request.checkouts.some(
                                (checkout) => checkout.worktreeRule === "unknown",
                              )
                            ? `Keeps ${folders}, the thread worktrees on ${listOf(request.keptWorktrees)}, and provider sessions on disk`
                            : `Keeps ${folders}, ${checkoutCount === 1 ? "its" : "their"} thread worktrees, and provider sessions on disk`}
                      </span>
                      <span className="flex flex-col gap-1">
                        {request.checkouts.map((checkout) => (
                          <span key={checkout.key} className="text-xs">
                            {checkout.location} · {checkout.workspaceRoot}
                          </span>
                        ))}
                      </span>
                      {/* While a machine is offline the amber line below gives this advice. */}
                      {checkoutCount > 1 && blockedBy?.reason !== "offline" ? (
                        <span className="mt-1.5 text-xs">
                          To remove just one checkout, use {settings}.
                        </span>
                      ) : null}
                    </span>
                  </li>
                </ul>
                <div ref={outcomeRef} className="flex flex-col gap-3">
                  {props.failure ? (
                    // What happened sits before what to do, which stays next to the buttons.
                    <Alert variant="error" controlAlignment="first-line">
                      <CircleAlertIcon aria-hidden />
                      <AlertTitle>{props.failure.title}</AlertTitle>
                      {failureText ? <AlertDescription>{failureText}</AlertDescription> : null}
                    </Alert>
                  ) : null}
                  {/* Announces when a machine connects, loads, or drops, or a checkout joins. */}
                  <p
                    id={closingLineId}
                    aria-live="polite"
                    className={cn(
                      blockedBy && blockedBy.reason !== "loading" && "text-warning-foreground",
                    )}
                  >
                    {blockedBy ? (
                      blockerMessage(blockedBy, checkoutCount, settings)
                    ) : (
                      <>
                        {joined.length > 0 && checkoutCount > 1 ? (
                          <span className="text-foreground">Now removes {scope}. </span>
                        ) : null}
                        {moreThreads > 0 ? (
                          <span className="text-foreground">
                            Now deletes {plural(moreThreads, "more thread")}.{" "}
                          </span>
                        ) : null}
                        {deletingMore.length > 0 ? (
                          <span className="text-foreground">
                            Now deletes more thread worktrees on{" "}
                            {listOf([
                              ...new Set(deletingMore.map((checkout) => checkout.worktreeName)),
                            ])}
                            {worktrees?.certainty === "possible" ? ", if any" : ""}.{" "}
                          </span>
                        ) : null}
                        {newlyRunning.length > 0 ? (
                          <span className="text-foreground">
                            {newlyRunning.length === 1
                              ? `Now stops "${newlyRunning[0]!.title}". `
                              : `Now stops ${newlyRunning.length} more unfinished threads. `}
                          </span>
                        ) : null}
                        <span className="whitespace-nowrap">This can't be undone.</span>
                        {props.confirmShortcutLabel ? (
                          <>
                            {" "}
                            {/* The remove button carries the shortcut for assistive technology. */}
                            <span aria-hidden className="whitespace-nowrap pointer-coarse:hidden">
                              Press <Kbd>{props.confirmShortcutLabel}</Kbd> to remove.
                            </span>
                          </>
                        ) : null}
                      </>
                    )}
                  </p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {/* The desktop app's smallest window needs the height for the summary. */}
            <AlertDialogFooter stacking="touch">
              <span role="status" className="sr-only">
                {props.pending ? `Removing ${request.name}` : ""}
              </span>
              <AlertDialogClose
                ref={cancelRef}
                render={<Button variant="outline" />}
                disabled={props.pending}
              >
                Cancel
              </AlertDialogClose>
              <Button
                variant="destructive"
                // Unlike disabled, keeps focus on the button while it can't run, so the shortcut
                // never reaches the browser from the page.
                aria-disabled={!canConfirm || undefined}
                // The closing line says why Remove waits, or that it can't be undone.
                aria-describedby={closingLineId}
                aria-keyshortcuts={props.confirmAriaKeyShortcuts}
                onClick={confirm}
              >
                <RemovingLabel removing={props.pending} icon={<Spinner aria-hidden />}>
                  <Trash2Icon aria-hidden />
                  {checkoutCount === 1 ? "Remove project" : `Remove ${scope}`}
                </RemovingLabel>
              </Button>
            </AlertDialogFooter>
          </>
        ) : null}
      </AlertDialogPopup>
    </AlertDialog>
  );
}
