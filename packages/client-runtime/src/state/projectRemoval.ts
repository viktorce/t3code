import { isListedThreadLineage, ProjectMutationError } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import {
  threadRuntimeCanArchive,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "./models.ts";

const isProjectMutationError = Schema.is(ProjectMutationError);

/** Machine names keep their own case; only "this machine" opens a sentence in lower case. */
export function sentenceStart(machine: string) {
  return machine.startsWith("this ") ? `T${machine.slice(1)}` : machine;
}

/** A removal that fails this way already happened elsewhere; older servers do not say so. */
export function isProjectNotFoundError(error: unknown): boolean {
  return isProjectMutationError(error) && error.reason === "not-found";
}

/** Why a removal stopped, what may already be gone, and what to do; each part may be absent. */
export interface ProjectRemovalFailure {
  readonly title: string;
  readonly cause: string | null;
  readonly loss: string | null;
  readonly advice: string | null;
}

export function projectRemovalFailureText(failure: ProjectRemovalFailure): string {
  return [failure.cause, failure.loss, failure.advice]
    .filter((sentence) => sentence !== null)
    .map((sentence) => (/[.!?]$/.test(sentence) ? sentence : `${sentence}.`))
    .join(" ");
}

/**
 * Names a checkout by title, then machine, then path. A view that already names the project, such
 * as the removal dialog, names the checkout without it.
 */
export function projectRemovalTarget<
  TMember extends Pick<EnvironmentProject, "title" | "workspaceRoot">,
>(
  member: TMember,
  members: ReadonlyArray<TMember>,
  machineOf: (member: TMember) => string,
  { projectNamed = false }: { readonly projectNamed?: boolean } = {},
) {
  if (members.length === 1) return projectNamed ? "the project" : `"${member.title}"`;
  const machine = machineOf(member);
  const twins = members.filter(
    (other) => (projectNamed || other.title === member.title) && machineOf(other) === machine,
  );
  if (twins.length === 1) {
    return projectNamed ? `the checkout on ${machine}` : `"${member.title}" on ${machine}`;
  }
  return projectNamed
    ? `the ${member.workspaceRoot} checkout on ${machine}`
    : `"${member.title}" (${member.workspaceRoot}) on ${machine}`;
}

type ProjectWaitReason = "loading" | "offline" | "denied";

/**
 * Whether a checkout's machine can take its removal now. A refused grant comes first, since
 * connecting can't help it. A session that hasn't loaded, like settings or threads that haven't,
 * only needs a moment; the confirmation counts those threads.
 */
export function projectRemovalReadiness(
  environment: Pick<EnvironmentPresentation, "connection" | "serverConfig"> | null | undefined,
  scope: "granted" | "denied" | "unknown",
  /** Whether its threads reflect the server now, not a cache or a resync in flight. */
  threadsLive: boolean,
): "ready" | ProjectWaitReason {
  if (scope === "denied") return "denied";
  if (environment?.connection.phase !== "connected") return "offline";
  return scope === "granted" && environment.serverConfig !== null && threadsLive
    ? "ready"
    : "loading";
}

/** A removal refused before it starts, because a machine isn't ready: why, and what to do. */
export function projectRemovalRefusal(
  title: string,
  readiness: ProjectWaitReason,
  machine: string,
): ProjectRemovalFailure {
  if (readiness === "denied") {
    return {
      title,
      cause: `This connection can't change projects on ${machine}`,
      loss: null,
      advice: null,
    };
  }
  return readiness === "loading"
    ? {
        title,
        cause: `${sentenceStart(machine)} is still loading`,
        loss: null,
        advice: "Try again in a moment",
      }
    : { title, cause: null, loss: null, advice: `Connect ${machine} and try again` };
}

/** The machines these checkouts wait for, or null. Connecting can't help a refusal, so it's first. */
export function findProjectBlocker<TMember>(
  members: ReadonlyArray<TMember>,
  readinessOf: (member: TMember) => "ready" | ProjectWaitReason,
  machineOf: (member: TMember) => string,
) {
  for (const reason of ["denied", "offline", "loading"] as const) {
    const blocked = members.filter((member) => readinessOf(member) === reason);
    if (blocked.length > 0) return { reason, machines: [...new Set(blocked.map(machineOf))] };
  }
  return null;
}

export type ProjectBlocker = NonNullable<ReturnType<typeof findProjectBlocker>>;

export function projectBlockerText({ reason, machines }: ProjectBlocker, goal: string): string {
  const names = listOf(machines);
  if (reason === "denied") return `This connection can't change projects on ${names}.`;
  if (reason === "offline") return `Connect ${names} to ${goal}.`;
  return `${sentenceStart(names)} ${machines.length === 1 ? "is" : "are"} still loading…`;
}

/** Why these checkouts can't all be removed, or changed as by a rename or a pin, yet; or null. */
export function projectWait<TMember>(
  members: ReadonlyArray<TMember>,
  readinessOf: (member: TMember) => "ready" | ProjectWaitReason,
  machineOf: (member: TMember) => string,
  action: "remove" | "change",
): string | null {
  const blocker = findProjectBlocker(members, readinessOf, machineOf);
  const removal = members.length === 1 ? "remove it" : "remove them";
  return (
    blocker && projectBlockerText(blocker, action === "remove" ? removal : "change this project")
  );
}

export function listOf(names: ReadonlyArray<string>) {
  return names.length <= 2
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

export type ProjectRemovalFailureKind = ProjectWaitReason | "interrupted" | "rejected";

/** What a removal that stopped partway says: what may already be gone, then what to do. */
export function describeProjectRemovalFailure(input: {
  readonly kind: ProjectRemovalFailureKind;
  readonly target: string;
  readonly machine: string;
  /** Checkouts this attempt removed before it stopped. */
  readonly removedCount: number;
  readonly error?: unknown;
  /** False in a view that hides the project list, such as a confirmation dialog. */
  readonly listInView: boolean;
}): ProjectRemovalFailure {
  const removed =
    input.removedCount === 0
      ? null
      : `${input.removedCount} other checkout${input.removedCount === 1 ? " was" : "s were"} already removed`;
  // Nothing was sent for this checkout, so none of its threads can be gone.
  if (input.kind !== "interrupted" && input.kind !== "rejected") {
    const title = `Failed to remove ${input.target}`;
    return { ...projectRemovalRefusal(title, input.kind, input.machine), loss: removed };
  }
  return {
    title:
      input.kind === "interrupted"
        ? `Couldn't confirm ${input.target} was removed`
        : `Failed to remove ${input.target}`,
    cause:
      input.kind === "interrupted"
        ? "The connection dropped"
        : // The server's generic mutation message only repeats the title.
          input.error instanceof Error && !isProjectMutationError(input.error)
          ? input.error.message
          : null,
    // The server deletes a project's threads before the project, so stopping can leave some deleted.
    loss: removed
      ? `${removed}, and some of this one's threads may be deleted`
      : "Some of its threads may already be deleted",
    advice:
      input.kind === "interrupted" && input.listInView
        ? "If the project is still listed, try again"
        : "Try again to finish",
  };
}

/**
 * What removing now would delete or stop beyond what the confirmation said, in the palette
 * dialog's words, or null when nothing grew. The confirmation shows a count and the threads it
 * stops, so more threads, or one that started running, need their own answer.
 */
export function projectRemovalGrowth<
  Thread extends Pick<EnvironmentThreadShell, "environmentId" | "id" | "title">,
>(confirmed: ProjectRemovalThreads<Thread>, now: ProjectRemovalThreads<Thread>): string | null {
  const keyOf = (thread: Thread) => `${thread.environmentId}:${thread.id}`;
  const stopping = new Set(confirmed.runningThreads.map(keyOf));
  const newlyRunning = now.runningThreads.filter((thread) => !stopping.has(keyOf(thread)));
  const moreDeleted = now.threadCount - confirmed.threadCount;
  if (moreDeleted <= 0 && newlyRunning.length === 0) return null;
  return [
    ...(moreDeleted > 0
      ? [`Now deletes ${moreDeleted} more thread${moreDeleted === 1 ? "" : "s"}.`]
      : []),
    ...(newlyRunning.length === 1
      ? [`Now stops "${newlyRunning[0]!.title}".`]
      : newlyRunning.length > 1
        ? [`Now stops ${newlyRunning.length} more unfinished threads.`]
        : []),
  ].join(" ");
}

interface ProjectRemovalThreads<Thread> {
  readonly runningThreads: ReadonlyArray<Thread>;
  readonly threadCount: number;
}

export function planProjectRemoval<
  Thread extends Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "lineage"> &
    Partial<Pick<EnvironmentThreadShell, "runtime">>,
>(options: {
  readonly members: ReadonlyArray<
    Pick<EnvironmentProject, "id" | "environmentId" | "title" | "workspaceRoot"> & {
      readonly environmentLabel?: string | null;
    }
  >;
  readonly groupMemberCount: number;
  readonly hasOtherMembers: boolean;
  readonly displayName: string;
  readonly threads: ReadonlyArray<Thread>;
  /** The members' threads this client does not hold: older settled threads its shell left out. */
  readonly unloadedThreadCount?: number;
}) {
  const { members, groupMemberCount, hasOtherMembers, displayName, threads } = options;
  const memberKeys = new Set(members.map((member) => `${member.environmentId}:${member.id}`));
  const projectThreads = threads.filter((thread) =>
    memberKeys.has(`${thread.environmentId}:${thread.projectId}`),
  );
  // Side chats and subagents go with their parent but never show in thread lists.
  const listedThreads = projectThreads.filter((thread) => isListedThreadLineage(thread.lineage));
  const threadCount = listedThreads.length + (options.unloadedThreadCount ?? 0);
  // Removal stops these; archiving refuses them.
  const runningThreads = listedThreads.filter((thread) => !threadRuntimeCanArchive(thread.runtime));
  const isWholeGroup = members.length === groupMemberCount;
  const targetKind = hasOtherMembers || !isWholeGroup ? "checkout" : "project";
  const singleMember = members.length === 1 ? members[0]! : null;
  const targetLabel = singleMember?.title ?? displayName;
  // A scope can hold several checkouts of the project, which the question counts.
  const target =
    targetKind === "checkout" && members.length > 1
      ? `${members.length} checkouts of "${displayName}"`
      : `${targetKind} "${targetLabel}"`;
  const confirmationMessage = [
    threadCount > 0
      ? `Remove ${target} and delete ${targetKind === "checkout" && members.length > 1 ? "their" : "its"} ${threadCount} thread${threadCount === 1 ? "" : "s"}?`
      : `Remove ${target}?`,
    ...(singleMember
      ? [
          `Path: ${singleMember.workspaceRoot}`,
          ...(singleMember.environmentLabel
            ? [`Environment: ${singleMember.environmentLabel}`]
            : []),
        ]
      : // A scope of some checkouts already counts them in the question.
        targetKind === "checkout"
        ? []
        : [
            members.length === 2
              ? "This removes both checkouts."
              : `This removes all ${members.length} checkouts.`,
          ]),
    ...(threadCount > 0
      ? [
          "Those threads and any archived threads are deleted from T3 Code. Provider sessions are kept.",
        ]
      : ["Any archived threads are deleted from T3 Code. Provider sessions are kept."]),
    ...(runningThreads.length > 0
      ? [
          `Stops ${runningThreads.length} unfinished thread${runningThreads.length === 1 ? "" : "s"}.`,
        ]
      : []),
    ...(isWholeGroup && !hasOtherMembers ? [] : ["The project's other checkouts stay."]),
    `${members.length === 1 ? "The project folder stays" : "Project folders stay"} on disk. Thread worktrees follow your storage cleanup settings.`,
    "This can't be undone.",
  ].join("\n");

  return {
    projectThreads,
    threadCount,
    runningThreads,
    targetKind,
    confirmationMessage,
  };
}
