import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts";
import {
  formatComposerContextReference,
  responseContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { afterEach, expect, it, vi } from "vite-plus/test";

const files = vi.hoisted(() => ({
  written: [] as string[],
  read: vi.fn(async (_name: string): Promise<string | undefined> => undefined),
}));
vi.mock("../platform/native.ts", () => ({
  t3Platform: () => ({
    readCacheFile: files.read,
    writeCacheFile: async (_name: string, contents: string) => {
      files.written.push(contents);
    },
  }),
}));

import {
  clearComposerDraft,
  finishComposerDraftReply,
  readComposerDraft,
  restoreComposerDraftReply,
  setComposerDraftReplyTo,
  setComposerDraftText,
  withDraftReply,
} from "./composerDrafts.ts";

const reply = (messageId: string) =>
  responseContextRecord({
    citation: {
      version: 1,
      environmentId: EnvironmentId.make("env"),
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make(messageId),
      text: "The build fails because the cache is stale.",
      start: 0,
      end: 43,
      prefix: "",
      suffix: "",
    },
    itemId: TurnItemId.make(`item-${messageId}`),
    subagents: [],
  });

afterEach(() => {
  vi.useRealTimers();
});

it("keeps a pending reply through a cleared draft and puts back one a failed send carried", () => {
  const first = reply("m1");
  setComposerDraftText("keeps", "why?");
  setComposerDraftReplyTo("keeps", first);
  clearComposerDraft("keeps");
  expect(readComposerDraft("keeps")).toEqual({ text: "", records: [], replyTo: first });

  finishComposerDraftReply("keeps", first);
  expect(readComposerDraft("keeps").replyTo).toBeUndefined();
  restoreComposerDraftReply("keeps", first);
  expect(readComposerDraft("keeps").replyTo).toBe(first);

  const second = reply("m2");
  setComposerDraftReplyTo("keeps", second);
  finishComposerDraftReply("keeps", first);
  restoreComposerDraftReply("keeps", first);
  expect(readComposerDraft("keeps").replyTo).toBe(second);
});

it("keeps the saved text and records under a reply chosen before they load", async () => {
  vi.useFakeTimers();
  let finishRead = (_raw: string) => {};
  files.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  vi.resetModules();
  const drafts = await import("./composerDrafts.ts");
  const mention = reply("m5");
  const text = `${formatComposerContextReference(mention)} why?`;
  const pending = reply("m6");
  drafts.setComposerDraftReplyTo("early", pending);
  finishRead(
    JSON.stringify({
      version: 1,
      drafts: { early: { text, context: { version: 1, records: [mention] } } },
    }),
  );
  await drafts.waitForComposerDraftsLoaded();
  expect(drafts.readComposerDraft("early")).toEqual({ text, records: [mention], replyTo: pending });
  await vi.runAllTimersAsync();
  expect(JSON.parse(files.written.at(-1)!).drafts.early).toEqual({
    text,
    context: { version: 1, records: [mention] },
    replyTo: pending,
  });
});

it("saves a draft that holds only a reply", async () => {
  vi.useFakeTimers();
  const pending = reply("m3");
  setComposerDraftReplyTo("saved", pending);
  await vi.runAllTimersAsync();
  expect(JSON.parse(files.written.at(-1)!).drafts.saved).toEqual({ text: "", replyTo: pending });
});

it("leads a send with the reply and carries its record once", () => {
  const pending = reply("m4");
  const reference = formatComposerContextReference(pending);
  expect(withDraftReply("why?", [pending], pending)).toEqual({
    text: `${reference} why?`,
    records: [pending],
  });
});
