import { findProjectBlocker } from "@t3tools/client-runtime/state/projects";
import type { WorktreeKeepWhen } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildRemoveProjectRequest,
  deletesMoreWorktrees,
  type RemoveProjectCheckout,
  weakestDeletingRule,
} from "./RemoveProjectDialog.logic";

function checkout(
  machine: string,
  overrides: Partial<RemoveProjectCheckout> = {},
): RemoveProjectCheckout {
  return {
    key: `${machine}:${overrides.workspaceRoot ?? "/work/acme"}`,
    location: machine === "this machine" ? "Local" : machine,
    machine,
    workspaceRoot: "/work/acme",
    cleanup: { worktreeOnDelete: false, worktreeKeepWhen: "uncommitted-changes" },
    hasWorktrees: false,
    threadCount: 0,
    ...overrides,
  };
}

const deletes = (worktreeKeepWhen: WorktreeKeepWhen) => ({
  cleanup: { worktreeOnDelete: true, worktreeKeepWhen },
});

describe("buildRemoveProjectRequest", () => {
  it.each([
    {
      name: "keeps worktrees when no rule deletes them",
      checkouts: [checkout("this machine", { hasWorktrees: true })],
      worktreeDeletion: null,
      keptWorktrees: ["this machine"],
    },
    {
      name: "says worktrees go when a deleting checkout has one",
      checkouts: [
        checkout("this machine", { ...deletes("uncommitted-changes"), hasWorktrees: true }),
      ],
      worktreeDeletion: { certainty: "known", keepWhen: "uncommitted-changes", only: null },
      keptWorktrees: [],
    },
    {
      name: "hedges when only archived threads could have worktrees",
      checkouts: [checkout("this machine", deletes("uncommitted-changes"))],
      worktreeDeletion: { certainty: "possible", keepWhen: "uncommitted-changes", only: null },
      keptWorktrees: [],
    },
    {
      name: "names the machines on each side when the rules differ by machine",
      checkouts: [
        checkout("vps", deletes("any-local-files")),
        checkout("this machine", { hasWorktrees: true }),
      ],
      worktreeDeletion: { certainty: "possible", keepWhen: "any-local-files", only: ["vps"] },
      keptWorktrees: ["this machine"],
    },
    {
      name: "names paths when one machine has checkouts on both sides",
      checkouts: [
        checkout("this machine", { ...deletes("uncommitted-changes"), workspaceRoot: "/work/a" }),
        checkout("this machine", { hasWorktrees: true, workspaceRoot: "/work/b" }),
        checkout("vps", { ...deletes("uncommitted-changes"), workspaceRoot: "/srv/b" }),
      ],
      worktreeDeletion: {
        certainty: "possible",
        keepWhen: "uncommitted-changes",
        only: ["this machine (/work/a)", "vps (/srv/b)"],
      },
      keptWorktrees: ["this machine (/work/b)"],
    },
    {
      name: "promises only the weakest protection among deleting checkouts",
      checkouts: [
        checkout("vps", deletes("any-local-files")),
        checkout("mac-mini", { ...deletes("tracked-changes"), hasWorktrees: true }),
      ],
      worktreeDeletion: { certainty: "known", keepWhen: "tracked-changes", only: null },
      keptWorktrees: [],
    },
    {
      name: "promises nothing about worktrees whose rule is unknown",
      checkouts: [checkout("vps", { cleanup: null, hasWorktrees: true })],
      worktreeDeletion: null,
      keptWorktrees: [],
    },
  ] as const)("$name", ({ checkouts, worktreeDeletion, keptWorktrees }) => {
    const request = buildRemoveProjectRequest({
      name: "Acme",
      threadCount: 0,
      runningThreads: [],
      checkouts,
    });
    expect(request.worktreeDeletion).toEqual(worktreeDeletion);
    expect(request.keptWorktrees).toEqual(keptWorktrees);
  });
});

describe("deletesMoreWorktrees", () => {
  it.each([
    ["keep", "tracked-changes", true],
    ["unknown", "any-local-files", true],
    ["uncommitted-changes", "tracked-changes", true],
    ["tracked-changes", "uncommitted-changes", false],
    ["any-local-files", "keep", false],
    ["keep", "unknown", false],
    ["uncommitted-changes", "uncommitted-changes", false],
  ] as const)("from %s to %s is %s", (before, after, expected) => {
    expect(deletesMoreWorktrees(before, after)).toBe(expected);
  });
});

it("shows the deleting rule that spares the least, if any deletes", () => {
  const spares = deletes("any-local-files").cleanup;
  const strict = deletes("tracked-changes").cleanup;
  const keeps = { ...strict, worktreeOnDelete: false };
  expect(weakestDeletingRule([keeps, spares])).toEqual(spares);
  expect(weakestDeletingRule([spares, strict])).toEqual(strict);
  expect(weakestDeletingRule([keeps])).toBeUndefined();
});

it("names denied machines before offline ones, and offline before loading ones", () => {
  const checkouts = [
    ["mac-mini", "loading"],
    ["vps", "offline"],
    ["vps", "offline"],
    ["work", "denied"],
  ] as const;
  const blockerOf = (count: number) =>
    findProjectBlocker(
      checkouts.slice(0, count),
      ([, readiness]) => readiness,
      ([machine]) => machine,
    );
  expect(blockerOf(4)).toEqual({ reason: "denied", machines: ["work"] });
  expect(blockerOf(3)).toEqual({ reason: "offline", machines: ["vps"] });
  expect(blockerOf(1)).toEqual({ reason: "loading", machines: ["mac-mini"] });
  expect(blockerOf(0)).toBeNull();
});
