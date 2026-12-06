import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2NotificationSource,
  type OrchestrationV2RemoteTaskChild,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { ThreadStructureTurnItem } from "./models.ts";
import { v2MessageRow } from "./orchestrationV2TestFixtures.ts";
import {
  deriveResponseSubagents,
  deriveThreadTurnSubagents,
  resolveSubagentPillSegment,
  resolveSubagentStopTarget,
} from "./threadSubagents.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

function subagent(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: ThreadId.make("thread-1"),
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("node-1"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make("thread-child"),
    nativeTaskRef: null,
    prompt: "Do the thing",
    title: "Worker",
    model: "gpt-5.4",
    status: "running",
    result: null,
    startedAt: at("2026-06-20T00:00:00.000Z"),
    completedAt: null,
    updatedAt: at("2026-06-20T00:00:01.000Z"),
    ...rest,
  };
}

const run = (
  id: string,
  status: "queued" | "running" | "completed" | "cancelled" | "rolled_back",
  overrides: { readonly ordinal?: number; readonly started?: boolean } = {},
) =>
  ({
    id: RunId.make(id),
    status,
    ordinal: overrides.ordinal ?? Number(id.slice("run-".length)),
    startedAt: overrides.started === false ? null : at("2026-06-20T00:00:00.000Z"),
  }) as never;
const activeRun = run("run-1", "running");
const finishedRun = run("run-1", "completed");

describe("deriveThreadTurnSubagents", () => {
  it.each(["running"] as const)("keeps finished workflows after a later %s turn", (status) => {
    const workflow = subagent({
      id: "workflow",
      status: "completed",
      workflow: { phases: [], agents: [] },
    });
    const turn = deriveThreadTurnSubagents({
      runs: [finishedRun, run("run-2", status)],
      subagents: [
        workflow,
        subagent({ id: "old", status: "completed" }),
        subagent({
          id: "recent",
          runId: RunId.make("run-2"),
          status,
          updatedAt: at("2026-06-20T00:00:09.000Z"),
        }),
      ],
    });

    expect(turn?.subagents.map((entry) => entry.id)).toEqual(["recent", "workflow"]);
    expect(resolveSubagentPillSegment(turn)).not.toBeNull();
  });

  it("scopes the roster to the active run and orders it by start time", () => {
    const turn = deriveThreadTurnSubagents({
      runs: [run("run-0", "completed"), activeRun],
      subagents: [
        subagent({ id: "b", startedAt: at("2026-06-20T00:00:05.000Z") }),
        subagent({ id: "old", runId: RunId.make("run-0"), status: "completed" }),
        subagent({ id: "a", startedAt: at("2026-06-20T00:00:02.000Z") }),
      ],
    });

    expect(turn?.runId).toBe("run-1");
    expect(turn?.subagents.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(turn?.turnActive).toBe(true);
  });

  it("lists every live agent from earlier turns once no turn is running", () => {
    const turn = deriveThreadTurnSubagents({
      runs: ["run-103", "run-105", "run-107", "run-109"].map((id) => run(id, "completed")),
      subagents: [
        subagent({
          id: "settled-103",
          runId: RunId.make("run-103"),
          status: "completed",
          startedAt: at("2026-06-20T00:00:00.000Z"),
          updatedAt: at("2026-06-20T00:00:04.000Z"),
        }),
        subagent({
          id: "bg-103",
          runId: RunId.make("run-103"),
          startedAt: at("2026-06-20T00:00:01.000Z"),
          updatedAt: at("2026-06-20T00:00:05.000Z"),
        }),
        subagent({
          id: "bg-105",
          runId: RunId.make("run-105"),
          startedAt: at("2026-06-20T00:00:02.000Z"),
          updatedAt: at("2026-06-20T00:00:06.000Z"),
        }),
        subagent({
          id: "bg-107",
          runId: RunId.make("run-107"),
          startedAt: at("2026-06-20T00:00:03.000Z"),
          updatedAt: at("2026-06-20T00:00:07.000Z"),
        }),
      ],
    });

    expect(turn?.subagents.map((entry) => entry.id)).toEqual(["bg-103", "bg-105", "bg-107"]);
    expect(resolveSubagentPillSegment(turn)?.label).toBe("3/3");
  });

  it("keeps the active turn's roster and adds a live agent from an earlier turn", () => {
    const turn = deriveThreadTurnSubagents({
      runs: [run("run-0", "completed"), activeRun],
      subagents: [
        subagent({ id: "background", runId: RunId.make("run-0") }),
        subagent({ id: "earlier-done", runId: RunId.make("run-0"), status: "completed" }),
        subagent({ id: "working", startedAt: at("2026-06-20T00:00:05.000Z") }),
        subagent({
          id: "done",
          status: "completed",
          startedAt: at("2026-06-20T00:00:06.000Z"),
        }),
      ],
    });

    expect(turn?.runId).toBe("run-1");
    expect(turn?.turnActive).toBe(true);
    expect(turn?.subagents.map((entry) => entry.id)).toEqual(["background", "working", "done"]);
    expect(resolveSubagentPillSegment(turn)?.label).toBe("2/3");
  });

  it("lists a workflow coordinator's members, which carry no run", () => {
    const turn = deriveThreadTurnSubagents({
      runs: [],
      subagents: [
        subagent({ id: "member-0", runId: null, startedAt: at("2026-06-20T00:00:01.000Z") }),
        subagent({
          id: "member-1",
          runId: null,
          status: "completed",
          startedAt: at("2026-06-20T00:00:02.000Z"),
        }),
      ],
    });

    expect(turn?.subagents.map((entry) => entry.id)).toEqual(["member-0", "member-1"]);
    expect(resolveSubagentPillSegment(turn)?.label).toBe("1/2");
  });

  it("keeps the finished agents reachable while their turn is the latest", () => {
    const turn = deriveThreadTurnSubagents({
      runs: [finishedRun],
      subagents: [
        subagent({ id: "a", status: "completed" }),
        subagent({ id: "b", status: "failed" }),
      ],
    });

    expect(resolveSubagentPillSegment(turn)?.label).toBe("2 done");
  });

  it("drops finished agents from the pill once a later turn ran without any", () => {
    const turn = deriveThreadTurnSubagents({
      runs: [finishedRun, run("run-2", "completed")],
      subagents: [subagent({ id: "a", status: "completed" })],
    });

    expect(resolveSubagentPillSegment(turn)).toBeNull();
  });

  it("keeps the latest turn's agents when an earlier turn's background agent finishes later", () => {
    const turn = deriveThreadTurnSubagents({
      runs: [finishedRun, run("run-2", "completed")],
      subagents: [
        subagent({ id: "late", status: "completed", updatedAt: at("2026-06-20T00:00:09.000Z") }),
        subagent({
          id: "latest",
          runId: RunId.make("run-2"),
          status: "completed",
          updatedAt: at("2026-06-20T00:00:05.000Z"),
        }),
      ],
    });

    expect(turn?.subagents.map((entry) => entry.id)).toEqual(["latest"]);
    expect(resolveSubagentPillSegment(turn)?.label).toBe("1 done");
  });
});

const stopAgent = {
  id: NodeId.make("agent"),
  threadId: ThreadId.make("parent"),
  childThreadId: ThreadId.make("child"),
  status: "running" as const,
  origin: "app_owned" as const,
  driver: ProviderDriverKind.make("codex"),
  runId: RunId.make("run"),
  nativeTaskRef: null,
};

describe("resolveSubagentStopTarget", () => {
  it.each(["pending", "running", "waiting"] as const)(
    "stops the parent task and child of an app-owned %s agent",
    (status) => {
      expect(resolveSubagentStopTarget({ ...stopAgent, status })).toEqual({
        kind: "subagent",
        input: { threadId: stopAgent.threadId, subagentId: stopAgent.id },
      });
      expect(resolveSubagentStopTarget({ ...stopAgent, status, childThreadId: null })).toBeNull();
    },
  );

  it.each(["idle", "completed", "failed", "cancelled", "interrupted"] as const)(
    "offers no Stop for a %s agent",
    (status) => {
      expect(resolveSubagentStopTarget({ ...stopAgent, status })).toBeNull();
    },
  );

  const native = {
    ...stopAgent,
    origin: "provider_native" as const,
    driver: ProviderDriverKind.make("claudeAgent"),
    childThreadId: null,
    nativeTaskRef: {
      driver: ProviderDriverKind.make("claudeAgent"),
      strength: "strong" as const,
      nativeId: "native-task",
    },
  };

  it("targets a supported native task without interrupting its parent run", () => {
    expect(resolveSubagentStopTarget(native)).toEqual({
      kind: "subagent",
      input: { threadId: native.threadId, subagentId: native.id },
    });
  });

  it("hides native Stop when the task cannot be identified or stopped", () => {
    expect(resolveSubagentStopTarget({ ...native, nativeTaskRef: null })).toBeNull();
    expect(
      resolveSubagentStopTarget({
        ...native,
        nativeTaskRef: { ...native.nativeTaskRef, strength: "weak" },
      }),
    ).toBeNull();
    expect(
      resolveSubagentStopTarget({
        ...native,
        nativeTaskRef: { ...native.nativeTaskRef, nativeId: null },
      }),
    ).toBeNull();
    expect(resolveSubagentStopTarget({ ...native, runId: null })).toBeNull();
    expect(resolveSubagentStopTarget({ ...native, status: "completed" })).toBeNull();
    expect(
      resolveSubagentStopTarget({ ...native, driver: ProviderDriverKind.make("codex") }),
    ).toBeNull();
  });

  it("stops the whole workflow through its own command", () => {
    const workflow = { name: "Review", phases: [], agents: [] };
    expect(resolveSubagentStopTarget({ ...native, workflow })).toEqual({
      kind: "workflow",
      input: { threadId: native.threadId, subagentId: native.id },
    });
    expect(resolveSubagentStopTarget({ ...native, workflow, status: "waiting" })).toBeNull();
    expect(resolveSubagentStopTarget({ ...stopAgent, workflow })).toBeNull();
    expect(resolveSubagentStopTarget({ ...native, workflow, nativeTaskRef: null })).toBeNull();
    expect(
      resolveSubagentStopTarget({
        ...native,
        workflow,
        nativeTaskRef: { ...native.nativeTaskRef, nativeId: "" },
      }),
    ).toBeNull();
  });
});

describe("deriveResponseSubagents", () => {
  const row = (id: string, fields: object) => {
    const base = v2MessageRow(id, 0);
    return { ...base, item: { ...base.item, ...fields } as ThreadStructureTurnItem };
  };
  const notice = (
    id: string,
    source: Partial<Extract<OrchestrationV2NotificationSource, { kind: "delegated_task" }>>,
  ) =>
    row(id, {
      type: "notification",
      source: {
        kind: "delegated_task",
        taskIds: [],
        ...source,
      } satisfies OrchestrationV2NotificationSource,
    });
  // Older history loads no `subagents`, so its tasks are known only from these items.
  const taskItem = (
    id: string,
    childThreadId: ThreadId | null,
    remoteChild?: OrchestrationV2RemoteTaskChild,
  ) =>
    row(id, {
      type: "subagent",
      subagentId: NodeId.make(id),
      childThreadId,
      ...(remoteChild ? { remoteChild } : {}),
    } satisfies Pick<
      Extract<ThreadStructureTurnItem, { type: "subagent" }>,
      "type" | "subagentId" | "childThreadId" | "remoteChild"
    >);

  it("collects the children named by the inputs just before the response", () => {
    const titles: Record<string, string> = {
      "env:child-local": "Stale title",
      "env:child-unloaded": "Read title",
      "linked:remote-child": "Remote read title",
      "env:item-child": "Item read title",
    };
    const found = deriveResponseSubagents(
      {
        visibleTurnItems: [
          taskItem("item-local", ThreadId.make("item-child")),
          taskItem("item-remote", null, {
            environmentId: EnvironmentId.make("linked"),
            threadId: ThreadId.make("item-remote-child"),
            label: "linked",
            title: "Item remote title",
          }),
          notice("older", { childThreadId: ThreadId.make("old-child") }),
          row("earlier", { type: "assistant_message" }),
          notice("notice", {
            taskIds: [
              NodeId.make("task-local"),
              NodeId.make("item-local"),
              NodeId.make("item-remote"),
            ],
            childThreadId: ThreadId.make("child-unloaded"),
          }),
          row("delivery", { senderThreadId: ThreadId.make("child-blank") }),
          row("response", { type: "assistant_message" }),
        ],
        subagents: [
          subagent({ id: "old", childThreadId: ThreadId.make("old-child"), title: "Old" }),
          subagent({
            id: "task-local",
            childThreadId: ThreadId.make("child-local"),
            title: "Reviewer",
          }),
          subagent({
            id: "task-remote",
            childThreadId: null,
            title: null,
            remoteChild: {
              environmentId: EnvironmentId.make("linked"),
              threadId: ThreadId.make("remote-child"),
              label: "linked",
            },
          }),
          subagent({ id: "task-blank", childThreadId: ThreadId.make("child-blank"), title: "  " }),
        ],
        messages: [
          {
            id: MessageId.make("delivery"),
            delegatedCompletion: {
              parentRunId: RunId.make("run-1"),
              generation: 1,
              taskIds: [NodeId.make("task-remote")],
            },
          } satisfies Pick<
            OrchestrationV2ConversationMessage,
            "id" | "delegatedCompletion"
          > as never,
        ],
      },
      EnvironmentId.make("env"),
      TurnItemId.make("response"),
      (ref) => titles[`${ref.environmentId}:${ref.threadId}`],
    );

    expect(found).toEqual([
      { threadId: "remote-child", environmentId: "linked", title: "Remote read title" },
      { threadId: "child-blank", title: "Agent" },
      { threadId: "child-unloaded", title: "Read title" },
      { threadId: "child-local", title: "Reviewer" },
      { threadId: "item-child", title: "Item read title" },
      { threadId: "item-remote-child", environmentId: "linked", title: "Item remote title" },
    ]);
  });
});
