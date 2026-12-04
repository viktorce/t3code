import type { WorktreeCleanupRules, WorktreeKeepWhen } from "@t3tools/contracts";

export interface RemoveProjectRequest {
  readonly name: string;
  readonly threadCount: number;
  /** The listed threads that removal stops; the key stays while a new thread gets its title. */
  readonly runningThreads: ReadonlyArray<{ readonly key: string; readonly title: string }>;
  /** What the storage rules do to its thread worktrees; null when no checkout's rules delete them. */
  readonly worktreeDeletion: {
    /** "possible" when none of the threads this client holds has one, since archived threads can. */
    readonly certainty: "known" | "possible";
    /** The weakest protection among the checkouts whose rules delete them. */
    readonly keepWhen: WorktreeKeepWhen;
    /** The checkouts whose rules delete them, named only when other checkouts keep theirs. */
    readonly only: ReadonlyArray<string> | null;
  } | null;
  /** The checkouts that keep the worktrees their threads have. */
  readonly keptWorktrees: ReadonlyArray<string>;
  readonly checkouts: ReadonlyArray<{
    readonly key: string;
    readonly location: string;
    /** How the worktree lines name it: its machine, with its path when one machine is on both sides. */
    readonly worktreeName: string;
    readonly workspaceRoot: string;
    readonly worktreeRule: WorktreeRule;
    /** Its threads, held or not, so older ones the list loads aren't mistaken for new ones. */
    readonly threadCount: number;
  }>;
}

/** What a checkout's storage rule does to its thread worktrees on removal. */
export type WorktreeRule = "keep" | "unknown" | WorktreeKeepWhen;

export interface RemoveProjectCheckout {
  readonly key: string;
  /** How the location label names the machine, such as "Local". */
  readonly location: string;
  /** How a sentence names the machine, such as "this machine". */
  readonly machine: string;
  readonly workspaceRoot: string;
  /** The checkout's worktree cleanup rule, or null while its machine's settings are unknown. */
  readonly cleanup: Pick<WorktreeCleanupRules, "worktreeOnDelete" | "worktreeKeepWhen"> | null;
  readonly hasWorktrees: boolean;
  readonly threadCount: number;
}

const KEEP_WHEN_STRENGTH: Record<WorktreeKeepWhen, number> = {
  "tracked-changes": 0,
  "uncommitted-changes": 1,
  "any-local-files": 2,
};

/** Kept or unknown spares the most; a deleting rule ranks by what it spares. */
function protectionOf(rule: WorktreeRule) {
  return rule === "keep" || rule === "unknown" ? 3 : KEEP_WHEN_STRENGTH[rule];
}

/** Whether a checkout's rule now deletes more of its worktrees: deletion turned on, or spares less. */
export function deletesMoreWorktrees(before: WorktreeRule, after: WorktreeRule): boolean {
  return protectionOf(after) < protectionOf(before);
}

type Cleanup = NonNullable<RemoveProjectCheckout["cleanup"]>;

/** Of the rules that may apply, the deleting one that spares the least, if any deletes. */
export function weakestDeletingRule(rules: ReadonlyArray<Cleanup>): Cleanup | undefined {
  return rules
    .filter((rule) => rule.worktreeOnDelete)
    .toSorted(
      (a, b) => KEEP_WHEN_STRENGTH[a.worktreeKeepWhen] - KEEP_WHEN_STRENGTH[b.worktreeKeepWhen],
    )[0];
}

function machinesOf(checkouts: ReadonlyArray<RemoveProjectCheckout>) {
  return [...new Set(checkouts.map((checkout) => checkout.machine))];
}

export function buildRemoveProjectRequest(
  input: Pick<RemoveProjectRequest, "name" | "threadCount" | "runningThreads"> & {
    readonly checkouts: ReadonlyArray<RemoveProjectCheckout>;
  },
): RemoveProjectRequest {
  // By machine, then path, so a repository's root comes before checkouts inside it.
  const checkouts = input.checkouts.toSorted(
    (left, right) =>
      left.location.localeCompare(right.location) ||
      left.workspaceRoot.localeCompare(right.workspaceRoot),
  );
  const weakestRule = weakestDeletingRule(checkouts.flatMap((checkout) => checkout.cleanup ?? []));
  const deletingCheckouts = checkouts.filter((checkout) => checkout.cleanup?.worktreeOnDelete);
  const keepingCheckouts = checkouts.filter((checkout) => !checkout.cleanup?.worktreeOnDelete);
  const keepingMachines = machinesOf(keepingCheckouts);
  const namePaths = machinesOf(deletingCheckouts).some((machine) =>
    keepingMachines.includes(machine),
  );
  const nameOf = (checkout: RemoveProjectCheckout) =>
    namePaths ? `${checkout.machine} (${checkout.workspaceRoot})` : checkout.machine;
  const namesOf = (checkouts: ReadonlyArray<RemoveProjectCheckout>) => [
    ...new Set(checkouts.map(nameOf)),
  ];
  return {
    ...input,
    // The storage rule also deletes worktrees of archived threads this client cannot see.
    worktreeDeletion:
      weakestRule === undefined
        ? null
        : {
            certainty: deletingCheckouts.some((checkout) => checkout.hasWorktrees)
              ? "known"
              : "possible",
            keepWhen: weakestRule.worktreeKeepWhen,
            only: keepingCheckouts.length === 0 ? null : namesOf(deletingCheckouts),
          },
    // A checkout whose rule this client doesn't know is in neither list: no promise either way.
    keptWorktrees: namesOf(
      keepingCheckouts.filter((checkout) => checkout.cleanup !== null && checkout.hasWorktrees),
    ),
    checkouts: checkouts.map((checkout) => ({
      key: checkout.key,
      location: checkout.location,
      worktreeName: nameOf(checkout),
      workspaceRoot: checkout.workspaceRoot,
      worktreeRule:
        checkout.cleanup === null
          ? "unknown"
          : checkout.cleanup.worktreeOnDelete
            ? checkout.cleanup.worktreeKeepWhen
            : "keep",
      threadCount: checkout.threadCount,
    })),
  };
}
