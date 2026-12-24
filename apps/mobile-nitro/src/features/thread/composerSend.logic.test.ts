import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { COMPOSER_CONTEXT_MAX_RECORDS } from "@t3tools/contracts/composerContext";
import {
  formatComposerContextReference,
  responseContextRecord,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { expect, it } from "vite-plus/test";

import { resolveComposerSend } from "./composerSend.logic.ts";

const environmentId = EnvironmentId.make("env");
const replyTo = (messageId: string) =>
  responseContextRecord({
    citation: {
      version: 1,
      environmentId,
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make(messageId),
      text: "The cache is stale.",
      start: 0,
      end: 19,
      prefix: "",
      suffix: "",
    },
    itemId: TurnItemId.make("item"),
    subagents: [],
  });
const reply = replyTo("m1");
const chip = formatComposerContextReference(reply);

const resolve = (text: string, input: Partial<Parameters<typeof resolveComposerSend>[0]> = {}) =>
  resolveComposerSend({
    text,
    records: [],
    reply,
    attachmentCount: 0,
    reviewCommentCount: 0,
    target: "thread",
    commands: {
      offersUsageLimits: true,
      handlesFork: true,
      offersFreshSession: true,
      codexFeedback: true,
    },
    ...input,
  });
const sends = (text: string) => ({ type: "message", outgoing: { text, records: [reply] } });

it.each([
  ["/usage-limits", "usage-limits"],
  ["/fork", "fork"],
  ["/clear", "fresh-session"],
])("runs %s only without a pending reply, which would be lost", (text, type) => {
  expect(resolve(text, { reply: undefined })).toEqual({ type });
  expect(resolve(text)).toEqual(sends(`${chip} ${text}`));
});

it("leaves a pending reply out of feedback", () => {
  expect(resolve("/feedback slow")).toEqual({ type: "feedback", reason: { reason: "slow" } });
});

it("leads a side chat's question with the reply, which is enough to ask about", () => {
  expect(resolve("/side why?")).toEqual({
    type: "side-chat",
    empty: false,
    outgoing: { text: `${chip} why?`, records: [reply] },
  });
  expect(resolve("/side")).toMatchObject({ empty: false, outgoing: { text: chip } });
  expect(resolve("/side", { reply: undefined })).toMatchObject({ type: "side-chat", empty: true });
  expect(resolve("/side", { reply: undefined, reviewCommentCount: 1 })).toMatchObject({
    empty: false,
  });
});

it("starts a side chat again from a restored one that holds its reply inline", () => {
  expect(resolve(`/side ${chip} why?`, { records: [reply], reply: undefined })).toEqual({
    type: "side-chat",
    empty: false,
    outgoing: { text: `${chip} why?`, records: [reply] },
  });
  const other = replyTo("m2");
  expect(resolve(`/side ${chip} why?`, { records: [reply], reply: other })).toEqual({
    type: "side-chat",
    empty: false,
    outgoing: {
      text: `${formatComposerContextReference(other)} ${chip} why?`,
      records: [other, reply],
    },
  });
});

it.each(["approval", "new-chat"] as const)("sends a command as text to: %s", (target) => {
  expect(resolve("/side why?", { target })).toEqual(sends(`${chip} /side why?`));
});

it("sends a reply with only review comments", () => {
  expect(resolve("", { reviewCommentCount: 1 })).toEqual(sends(chip));
});

it("saves a queued edit but does not turn it into a side chat", () => {
  expect(resolve("why?", { target: "queued-edit" })).toEqual({ type: "queued-edit" });
  expect(resolve("/side why?", { target: "queued-edit" })).toEqual({ type: "queued-side-chat" });
});

it("blocks a reply on top of the most records a message can carry", () => {
  const records = Array.from({ length: COMPOSER_CONTEXT_MAX_RECORDS }, (_, index) =>
    threadContextRecord({ environmentId, threadId: ThreadId.make(`t${index}`) }, "Thread"),
  );
  expect(resolve("why?", { records })).toEqual({ type: "too-many-records" });
  expect(resolve("why?", { records, reply: undefined }).type).toBe("message");
});
