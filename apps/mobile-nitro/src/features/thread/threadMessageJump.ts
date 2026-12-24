import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  messageFoldRunId,
  threadFeedEntryMatchesSource,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import type { StackNavigationProp } from "nitro-ui-navigation";

import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { threadLinkStep } from "./messageLinks.ts";

// The thread screen finishes a request once the message is in view or cannot be found. A request
// whose thread never showed lapses, so a later plain open does not jump, as on apps/mobile.
const PENDING_JUMP_MS = 30_000;

export const threadMessageJumpAtom = Atom.family((_threadKey: string) =>
  Atom.make<{ readonly messageId: MessageId; readonly at: number } | null>(null).pipe(
    Atom.keepAlive,
  ),
);

export function requestThreadMessageJump(ref: ScopedThreadRef, messageId: MessageId): void {
  appAtomRegistry.set(threadMessageJumpAtom(scopedThreadKey(ref)), { messageId, at: Date.now() });
}

export function finishThreadMessageJump(threadKey: string): void {
  appAtomRegistry.set(threadMessageJumpAtom(threadKey), null);
}

/** Counts the messages this device's composer sent to a thread; one synced in does not count. */
export const threadLocalSendsAtom = Atom.family((_threadKey: string) =>
  Atom.make(0).pipe(Atom.keepAlive),
);

/** Counts a send and drops a jump still loading, which would otherwise land over it. */
export function noteThreadLocalSend(threadKey: string): void {
  Atom.batch(() => {
    finishThreadMessageJump(threadKey);
    appAtomRegistry.update(threadLocalSendsAtom(threadKey), (count) => count + 1);
  });
}

/** The message a request still asks the thread to show. */
export function pendingThreadMessageJump(
  request: { readonly messageId: MessageId; readonly at: number } | null,
): MessageId | null {
  return request !== null && Date.now() - request.at < PENDING_JUMP_MS ? request.messageId : null;
}

/** Shows the message a citation points at, going to its thread when that is not the one open. */
export function openThreadMessage(
  navigation: StackNavigationProp<DetailRoutes>,
  current: ScopedThreadRef,
  citation: AssistantCitation,
): void {
  requestThreadMessageJump(citation, citation.messageId);
  if (citation.environmentId === current.environmentId && citation.threadId === current.threadId)
    return;
  const { routes, index } = navigation.getState();
  const step = threadLinkStep(routes, index, citation);
  if (step === "stay") return;
  // A thread in the inspector is not the screen on top, so Back would close more than it.
  if (step === "pop" && threadLinkStep(routes, index, current) === "stay") {
    navigation.goBack();
    return;
  }
  navigation.push("Thread", {
    environmentId: citation.environmentId,
    threadId: citation.threadId,
    title: "",
    subtitle: "",
  });
}

export type ThreadMessageJumpStep =
  | { readonly type: "row"; readonly entry: ThreadFeedEntry; readonly messageId: MessageId }
  | {
      readonly type: "expand";
      readonly runId: RunId;
      readonly deferredWorkItemIds: ReadonlyArray<string> | undefined;
    }
  | { readonly type: "load" | "wait" | "missing" };

/** What the timeline does next to bring a requested message into view. */
export function resolveThreadMessageJump(input: {
  readonly messageId: MessageId;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly presented: ReadonlyArray<ThreadFeedEntry>;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly expandedRuns: ReadonlySet<RunId>;
  readonly hasMoreHistory: boolean;
  readonly historyLoading: boolean;
  readonly historyError: unknown;
}): ThreadMessageJumpStep {
  const { messageId, feed, presented } = input;
  const entry = presented.find((candidate) => threadFeedEntryMatchesSource(candidate, messageId));
  if (entry) return { type: "row", entry, messageId };
  if (feed.some((candidate) => threadFeedEntryMatchesSource(candidate, messageId))) {
    const runId = messageFoldRunId(feed, messageId, presented, input.latestRun);
    // An open fold that still lacks the message will not show it.
    if (runId === null || input.expandedRuns.has(runId)) return { type: "missing" };
    const fold = presented.find(
      (candidate) => candidate.type === "run-fold" && candidate.runId === runId,
    );
    return {
      type: "expand",
      runId,
      deferredWorkItemIds: fold?.type === "run-fold" ? fold.deferredWorkItemIds : undefined,
    };
  }
  if (input.historyLoading) return { type: "wait" };
  // A message the feed lacks is above its top or inside a deferred turn.
  const unloaded =
    input.hasMoreHistory || input.items.some((row) => row.item.deferredWork?.deferredTurn === true);
  return unloaded && input.historyError === null ? { type: "load" } : { type: "missing" };
}

/** The row the timeline's native list holds in view. */
export interface TimelineAnchor {
  /** The user message at the top, null for the end, undefined until the first rows decide. */
  readonly openAnchorKey: string | null | undefined;
  /** The row a jump landed on, held over `openAnchorKey` until this device sends a message. */
  readonly jumpRow: {
    readonly entry: ThreadFeedEntry;
    readonly messageId: MessageId;
    /** Flipped by a repeat jump to the same row, so the list anchors it again. */
    readonly rearm: boolean;
    readonly localSends: number;
    /** The last user message before any send, so the sent one is told from it. */
    readonly lastUserKey: string | undefined;
  } | null;
}

/**
 * The anchor once new rows are built, and what the screen does for it. `deferRows` holds the rows
 * until the changed anchor reaches the list, so it never paints its end first.
 */
export function nextTimelineAnchor(
  anchor: TimelineAnchor,
  input: {
    /** The pending jump's step, null without one. */
    readonly step: ThreadMessageJumpStep | null;
    readonly lastUserKey: string | undefined;
    readonly localSends: number;
    readonly openAtLastUserMessage: boolean;
    /** Setup and pending rows can arrive before the feed; only its own rows decide the anchor. */
    readonly hasFeed: boolean;
    /** Whether the list already shows rows. */
    readonly hasRows: boolean;
  },
): {
  /** The same object while nothing moves. */
  readonly anchor: TimelineAnchor;
  readonly deferRows: boolean;
  readonly jumpAction:
    | Extract<ThreadMessageJumpStep, { readonly type: "expand" }>
    | { readonly type: "load" | "finish" | "scroll-to-end" }
    | null;
} {
  const { step, lastUserKey, localSends, hasRows } = input;
  let { openAnchorKey, jumpRow } = anchor;
  if (jumpRow?.localSends === localSends && jumpRow.lastUserKey !== lastUserKey) {
    jumpRow = { ...jumpRow, lastUserKey };
  }
  if (jumpRow !== null && jumpRow.localSends !== localSends) {
    if (!input.openAtLastUserMessage) {
      return {
        anchor: { openAnchorKey: null, jumpRow: null },
        deferRows: true,
        // Letting go of the row leaves the list where it is, and it follows its end only from there.
        jumpAction: { type: "scroll-to-end" },
      };
    }
    // The send counts before its row arrives, so the jump holds until there is one to move to.
    if (lastUserKey !== undefined && lastUserKey !== jumpRow.lastUserKey) {
      return {
        anchor: { openAnchorKey: lastUserKey, jumpRow: null },
        deferRows: true,
        jumpAction: null,
      };
    }
  } else if (openAnchorKey === undefined) {
    // A jump the thread was pushed for lands first.
    if (input.hasFeed && step === null) {
      openAnchorKey = (input.openAtLastUserMessage ? lastUserKey : undefined) ?? null;
      return {
        anchor: { openAnchorKey, jumpRow },
        deferRows: openAnchorKey !== null,
        jumpAction: null,
      };
    }
  } else if (openAnchorKey !== null && lastUserKey) {
    // A message sent after opening takes the anchor, so its turn comes into view.
    openAnchorKey = lastUserKey;
  }
  const next =
    openAnchorKey === anchor.openAnchorKey && jumpRow === anchor.jumpRow
      ? anchor
      : { openAnchorKey, jumpRow };
  switch (step?.type) {
    case "row": {
      const { entry, messageId } = step;
      const rearm = jumpRow?.entry.id === entry.id && !jumpRow.rearm;
      return {
        anchor: { openAnchorKey, jumpRow: { entry, messageId, rearm, localSends, lastUserKey } },
        deferRows: !hasRows,
        jumpAction: { type: "finish" },
      };
    }
    case "expand":
      return { anchor: next, deferRows: !hasRows, jumpAction: step };
    case "load":
      return { anchor: next, deferRows: false, jumpAction: { type: "load" } };
    case "missing":
      // The opening anchor waited for the jump, so it still has to reach the list first.
      if (input.hasFeed)
        return { anchor: next, deferRows: !hasRows, jumpAction: { type: "finish" } };
  }
  return { anchor: next, deferRows: false, jumpAction: null };
}
