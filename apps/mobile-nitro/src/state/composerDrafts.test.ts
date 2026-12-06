import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts";
import {
  formatComposerContextReference,
  responseContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { expect, it, vi } from "vite-plus/test";

const files = vi.hoisted(() => ({ written: [] as string[] }));
vi.mock("../platform/native.ts", () => ({
  t3Platform: () => ({
    readCacheFile: async () => undefined,
    writeCacheFile: async (_name: string, contents: string) => {
      files.written.push(contents);
    },
  }),
}));

import {
  clearComposerDraft,
  finishComposerDraftReply,
  readComposerDraft,
  restoreComposerDraft,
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

it("keeps a pending reply until the send that carried it finishes", () => {
  const first = reply("m1");
  setComposerDraftText("keeps", "why?");
  setComposerDraftReplyTo("keeps", first);
  clearComposerDraft("keeps");
  restoreComposerDraft("keeps", "why?", []);
  expect(readComposerDraft("keeps")).toEqual({ text: "why?", records: [], replyTo: first });

  const second = reply("m2");
  setComposerDraftReplyTo("keeps", second);
  finishComposerDraftReply("keeps", first);
  expect(readComposerDraft("keeps").replyTo).toBe(second);
  finishComposerDraftReply("keeps", second);
  expect(readComposerDraft("keeps").replyTo).toBeUndefined();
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
