import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  COMPOSER_CONTEXT_MAX_RECORDS,
  type ResponseContextRecord,
} from "@t3tools/contracts/composerContext";
import {
  formatComposerContextReference,
  responseContextRecord,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { queuedEditPayload } from "./queuedEditReply.ts";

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

const original = reply("m1");
const save = (text: string, replyTo: ResponseContextRecord | undefined) =>
  queuedEditPayload({
    text,
    attachments: [],
    records: [original],
    addedRecords: [],
    replyTo,
  });

describe("queuedEditPayload", () => {
  it("drops a cancelled reply's record and still sends the emptied context", () => {
    expect(save("why?", undefined)).toEqual({
      text: "why?",
      context: { version: 1, records: [] },
    });
  });

  it("leads the text with a changed reply", () => {
    const changed = reply("m2");
    expect(save("why?", changed)).toEqual({
      text: `${formatComposerContextReference(changed)} why?`,
      context: { version: 1, records: [changed] },
    });
  });

  it("keeps one record for a response the body still points at", () => {
    const body = `as ${formatComposerContextReference(original)} said`;
    expect(save(body, undefined).context.records).toEqual([original]);
    expect(save(body, original).context.records).toEqual([original]);
  });

  it("makes room for a reply when an original mention is deleted from a full message", () => {
    const records = Array.from({ length: COMPOSER_CONTEXT_MAX_RECORDS }, (_, index) =>
      threadContextRecord(
        { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make(`t${index}`) },
        "Thread",
      ),
    );
    const kept = records.slice(1);
    const { context } = queuedEditPayload({
      text: kept.map(formatComposerContextReference).join(" "),
      attachments: [],
      records,
      addedRecords: [],
      replyTo: original,
    });
    expect(context.records).toEqual([original, ...kept]);
  });
});
