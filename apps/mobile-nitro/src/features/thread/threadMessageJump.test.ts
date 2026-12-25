import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  pendingThreadMessageJump,
  requestThreadMessageJump,
} from "@t3tools/client-runtime/thread-message-jump";
import {
  buildThreadFeed,
  createThreadFeedCache,
  deriveThreadFeedPresentation,
} from "@t3tools/client-runtime/work-log/thread-feed";
import {
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { appAtomRegistry } from "../../state/registry.ts";
import {
  goToCitedMessage,
  nextTimelineAnchor,
  noteThreadLocalSend,
  resolveThreadMessageJump,
  threadLocalSendsAtom,
  type ThreadMessageJumpStep,
  type TimelineAnchor,
} from "./threadMessageJump.ts";

const threadId = ThreadId.make("thread-jump");
const runId = RunId.make("run-1");

function base(id: string, ordinal: number) {
  const timestamp = DateTime.makeUnsafe(`2026-06-20T00:00:0${ordinal}.000Z`);
  return {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: timestamp,
    completedAt: timestamp,
    updatedAt: timestamp,
  };
}

const row = (id: string, ordinal: number) => ({
  position: ordinal,
  visibility: "local" as const,
  sourceThreadId: threadId,
  sourceItemId: TurnItemId.make(id),
});

const assistant = (
  id: string,
  ordinal: number,
  text: string,
): OrchestrationV2ProjectedTurnItem => ({
  ...row(id, ordinal),
  item: {
    ...base(id, ordinal),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming: false,
    attachments: [],
  },
});

const items: ReadonlyArray<OrchestrationV2ProjectedTurnItem> = [
  {
    ...row("user", 0),
    item: {
      ...base("user", 0),
      type: "user_message",
      messageId: MessageId.make("user"),
      createdBy: "user",
      creationSource: "mobile",
      inputIntent: "turn_start",
      text: "Investigate the build",
      attachments: [],
    },
  },
  assistant("progress", 1, "Looking at the cache."),
  {
    ...row("command", 2),
    item: { ...base("command", 2), type: "command_execution", input: "pnpm test", exitCode: 0 },
  },
  assistant("final", 3, "The cache was stale."),
];

function resolve(
  sourceId: string,
  history: Partial<Parameters<typeof resolveThreadMessageJump>[0]>,
) {
  const cache = createThreadFeedCache();
  const feed = buildThreadFeed(items, { cache });
  const presented = deriveThreadFeedPresentation(
    feed,
    null,
    new Set(),
    new Set(),
    null,
    false,
    cache,
  );
  return resolveThreadMessageJump({
    sourceId: MessageId.make(sourceId),
    items,
    feed,
    presented,
    latestRun: null,
    expandedRuns: new Set<RunId>(),
    hasMoreHistory: false,
    historyLoading: false,
    historyError: null,
    ...history,
  });
}

describe("resolveThreadMessageJump", () => {
  it("lands on a shown message and opens the fold that hides one", () => {
    expect(resolve("final", {})).toMatchObject({ _tag: "show", entry: { id: "final" } });
    expect(resolve("progress", {})).toMatchObject({ _tag: "unfold", fold: { runId } });
    // An open fold without the message would otherwise hold the jump until it lapses.
    expect(resolve("progress", { expandedRuns: new Set([runId]) })).toEqual({ _tag: "hidden" });
  });

  it("loads earlier history for a message above the feed, then gives up", () => {
    expect(resolve("older", { hasMoreHistory: true })).toEqual({ _tag: "load" });
    expect(resolve("older", { hasMoreHistory: true, historyLoading: true })).toEqual({
      _tag: "wait",
    });
    expect(resolve("older", { hasMoreHistory: true, historyError: new Error("offline") })).toEqual({
      _tag: "hidden",
    });
    expect(resolve("older", {})).toEqual({ _tag: "hidden" });
  });

  it("loads a message inside a deferred turn when no earlier history is left", () => {
    const deferred = items.map((entry) =>
      entry.item.type === "command_execution"
        ? {
            ...entry,
            item: {
              ...entry.item,
              deferredWork: {
                cursor: "c",
                itemCount: 9,
                lastOrdinal: 9,
                deferredTurn: true as const,
              },
            },
          }
        : entry,
    );
    expect(resolve("older", { items: deferred })).toEqual({ _tag: "load" });
  });
});

describe("nextTimelineAnchor", () => {
  const land = (id: string) => resolve(id, {});
  const next = (anchor: TimelineAnchor, input: Partial<Parameters<typeof nextTimelineAnchor>[1]>) =>
    nextTimelineAnchor(anchor, {
      step: null,
      lastUserKey: "u1",
      localSends: 0,
      openAtLastUserMessage: false,
      hasFeed: true,
      hasRows: true,
      ...input,
    });
  const atEnd: TimelineAnchor = { openAnchorKey: null, jumpRow: null };
  const undecided: TimelineAnchor = { openAnchorKey: undefined, jumpRow: null };

  it("opens at the last user message once the feed has rows", () => {
    expect(next(undecided, { openAtLastUserMessage: true, hasFeed: false })).toEqual({
      anchor: undecided,
      deferRows: false,
      jumpAction: null,
    });
    expect(next(undecided, { openAtLastUserMessage: true, hasRows: false })).toEqual({
      anchor: { openAnchorKey: "u1", jumpRow: null },
      deferRows: true,
      jumpAction: null,
    });
  });

  it.each([
    [true, { openAnchorKey: "u1", jumpRow: null }],
    [false, atEnd],
  ])("holds a jump through synced messages (opens at the last one: %s)", (pref, opened) => {
    const openAtLastUserMessage = pref;
    const landed = next(opened, { openAtLastUserMessage, step: land("final") });
    expect(landed).toMatchObject({
      anchor: { jumpRow: { entry: { id: "final" } } },
      deferRows: false,
      jumpAction: { _tag: "finish" },
    });
    const synced = next(landed.anchor, { openAtLastUserMessage, lastUserKey: "u2" });
    expect(synced).toMatchObject({ deferRows: false, jumpAction: null });
    expect(synced.anchor.jumpRow).toEqual({ ...landed.anchor.jumpRow, lastUserKey: "u2" });
    // The anchor is state, so a pass that moves nothing must return the same one.
    expect(next(synced.anchor, { openAtLastUserMessage, lastUserKey: "u2" }).anchor).toBe(
      synced.anchor,
    );
  });

  it("follows the end from a message sent after a jump", () => {
    const { anchor } = next(atEnd, { step: land("final"), localSends: 1 });
    const sent = next(anchor, { localSends: 2 });
    expect(sent).toEqual({
      anchor: atEnd,
      deferRows: true,
      jumpAction: { _tag: "scroll-to-end" },
    });
    // The sent message arrives on a list that holds no row.
    expect(next(sent.anchor, { localSends: 2, lastUserKey: "u2" })).toEqual({
      anchor: sent.anchor,
      deferRows: false,
      jumpAction: null,
    });
  });

  it.each([
    { name: "a send", landedAt: "u1", beforeSend: "u1", sent: "u2" },
    { name: "a synced message, then a send", landedAt: "u1", beforeSend: "u2", sent: "u3" },
    { name: "a thread's first message", landedAt: undefined, beforeSend: undefined, sent: "u1" },
  ])(
    "moves once, to the sent message, when threads open at the last one: $name",
    ({ landedAt, beforeSend, sent }) => {
      const pref = { openAtLastUserMessage: true };
      const landed = next(undecided, { ...pref, step: land("final"), lastUserKey: landedAt });
      const { anchor } = next(landed.anchor, { ...pref, lastUserKey: beforeSend });
      const held = next(anchor, { ...pref, localSends: 1, lastUserKey: beforeSend });
      expect(held).toEqual({ anchor, deferRows: false, jumpAction: null });
      expect(held.anchor.jumpRow).not.toBeNull();
      expect(next(held.anchor, { ...pref, localSends: 1, lastUserKey: sent })).toEqual({
        anchor: { openAnchorKey: sent, jumpRow: null },
        deferRows: true,
        jumpAction: null,
      });
    },
  );

  it("lands a jump made while a sent message is still on its way", () => {
    const pref = { openAtLastUserMessage: true };
    const { anchor } = next(undecided, { ...pref, step: land("final") });
    const again = next(anchor, { ...pref, localSends: 1, step: land("user") }).anchor;
    expect(again.jumpRow).toMatchObject({ entry: { id: "user" }, localSends: 1 });
    const arrived = next(again, { ...pref, localSends: 1, lastUserKey: "u2" });
    expect(arrived.anchor.jumpRow).toMatchObject({ entry: { id: "user" } });
  });

  it("re-arms the row on every repeat jump to it", () => {
    const rearms: Array<boolean | undefined> = [];
    let anchor = atEnd;
    for (const id of ["final", "final", "final", "user"]) {
      anchor = next(anchor, { step: land(id) }).anchor;
      rearms.push(anchor.jumpRow?.rearm);
    }
    expect(rearms).toEqual([false, true, false, false]);
  });

  it("gives a pushed thread its jump before its first rows and its opening anchor", () => {
    const pushed = { openAtLastUserMessage: true, hasRows: false };
    const step = (_tag: "load" | "hidden"): ThreadMessageJumpStep => ({ _tag });
    expect(next(undecided, { ...pushed, step: land("final") })).toMatchObject({
      anchor: { openAnchorKey: undefined, jumpRow: { entry: { id: "final" } } },
      deferRows: true,
    });
    expect(next(undecided, { ...pushed, step: land("progress") })).toMatchObject({
      anchor: undecided,
      deferRows: true,
      jumpAction: { _tag: "unfold", fold: { runId } },
    });
    expect(next(undecided, { ...pushed, step: step("load") })).toEqual({
      anchor: undecided,
      deferRows: false,
      jumpAction: { _tag: "load" },
    });
    // A thread still loading its feed can yet show the message.
    expect(next(undecided, { ...pushed, hasFeed: false, step: step("hidden") })).toMatchObject({
      anchor: undecided,
      jumpAction: null,
    });
    expect(next(undecided, { ...pushed, step: step("hidden") })).toEqual({
      anchor: undecided,
      deferRows: true,
      jumpAction: { _tag: "finish" },
    });
  });
});

describe("goToCitedMessage", () => {
  const environmentId = EnvironmentId.make("env");
  const thread = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });
  const open = (stack: ReadonlyArray<string>, current: string, target: string) => {
    const moves: string[] = [];
    goToCitedMessage(
      {
        getState: () => ({
          routes: stack.map((id) => ({ name: "Thread", params: thread(id) })),
          index: stack.length - 1,
        }),
        goBack: () => moves.push("pop"),
        push: () => moves.push("push"),
      } as unknown as Parameters<typeof goToCitedMessage>[0],
      thread(current),
      {
        ...thread(target),
        version: 1,
        messageId: MessageId.make("final"),
        text: "text",
        start: 0,
        end: 4,
        prefix: "",
        suffix: "",
      },
    );
    return moves;
  };

  it.each([
    ["stays on the thread shown", ["main", "side"], "side", "side", []],
    ["returns to the thread below", ["main", "side"], "side", "main", ["pop"]],
    ["pushes any other thread", ["main", "side"], "side", "other", ["push"]],
    ["stays beside an inspector on the thread", ["below", "main"], "side", "main", []],
    [
      "pushes from an inspector over the thread below",
      ["below", "main"],
      "side",
      "below",
      ["push"],
    ],
  ])("%s", (_, stack, current, target, moves) => {
    expect(open(stack, current, target)).toEqual(moves);
  });
});

describe("noteThreadLocalSend", () => {
  it("counts the send and drops only the sending thread's request", () => {
    const environmentId = EnvironmentId.make("env");
    const key = scopedThreadKey({ environmentId, threadId });
    const other = scopedThreadKey({ environmentId, threadId: ThreadId.make("other") });
    requestThreadMessageJump(key, MessageId.make("final"));
    noteThreadLocalSend(other);
    expect(appAtomRegistry.get(threadLocalSendsAtom(key))).toBe(0);
    expect(pendingThreadMessageJump(key)).toBe("final");
    noteThreadLocalSend(key);
    expect(appAtomRegistry.get(threadLocalSendsAtom(key))).toBe(1);
    expect(pendingThreadMessageJump(key)).toBeNull();
  });
});
