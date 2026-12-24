import type {
  ComposerContextRecord,
  OrchestrationMessageContext,
  ResponseContextRecord,
} from "@t3tools/contracts/composerContext";
import {
  collectComposerContextReferences,
  restoreAttachmentOnlyBootstrapPrompt,
  withLeadingReply,
} from "@t3tools/shared/composerContextReferences";
import { trimMessageText } from "@t3tools/shared/model";

/**
 * The text and context a saved queued edit sends, its reply leading the body. The context always
 * goes, so a removed reply leaves the message.
 */
export function queuedEditPayload(input: {
  readonly text: string;
  readonly attachments: ReadonlyArray<{ readonly id: string }>;
  /** The queued message's own records; the composer's draft holds only those added since. */
  readonly records: ReadonlyArray<ComposerContextRecord>;
  readonly addedRecords: ReadonlyArray<ComposerContextRecord>;
  readonly replyTo: ResponseContextRecord | undefined;
}): { readonly text: string; readonly context: OrchestrationMessageContext } {
  const body = trimMessageText(input.text);
  const referenced = new Set(
    collectComposerContextReferences(body).map((reference) => reference.contextId),
  );
  const kept = input.records.filter((record) =>
    "attachmentId" in record
      ? input.attachments.some((attachment) => attachment.id === record.attachmentId)
      : referenced.has(record.contextId),
  );
  const records = [
    ...new Map(
      [...kept, ...input.addedRecords].map((record) => [record.contextId, record] as const),
    ).values(),
  ];
  const outgoing = withLeadingReply(body, records, input.replyTo);
  return {
    text: restoreAttachmentOnlyBootstrapPrompt(outgoing.text, input.attachments.length > 0),
    context: { version: 1, records: outgoing.records },
  };
}
