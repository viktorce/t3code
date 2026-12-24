import { parseCodexFeedbackCommand } from "@t3tools/client-runtime/state/threads";
import {
  COMPOSER_CONTEXT_MAX_RECORDS,
  type ComposerContextRecord,
  type ResponseContextRecord,
} from "@t3tools/contracts/composerContext";
import { withLeadingReply } from "@t3tools/shared/composerContextReferences";
import {
  isClearComposerCommand,
  isForkComposerCommand,
  parseSideChatCommand,
} from "@t3tools/shared/composerTrigger";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";

import type { useComposerLocalCommands } from "./composerLocalCommands.ts";

/** What a send does with the draft: runs a command, saves a queued edit or sends `outgoing`. */
export function resolveComposerSend(input: {
  readonly text: string;
  readonly records: ReadonlyArray<ComposerContextRecord>;
  readonly reply: ResponseContextRecord | undefined;
  readonly attachmentCount: number;
  readonly reviewCommentCount: number;
  /** Only a send to the thread itself reads its commands; an approval takes them as its answer. */
  readonly target: "thread" | "approval" | "new-chat" | "queued-edit";
  readonly commands: Pick<
    ReturnType<typeof useComposerLocalCommands>,
    "offersUsageLimits" | "handlesFork" | "offersFreshSession" | "codexFeedback"
  >;
}) {
  const { text, records, reply, target, commands } = input;
  const outgoing = withLeadingReply(text, records, reply);
  // A reply can go on top of a draft that already holds every record a message can carry.
  if (outgoing.records.length > COMPOSER_CONTEXT_MAX_RECORDS) {
    return { type: "too-many-records" } as const;
  }
  const holdsNothingElse = input.attachmentCount === 0 && outgoing.records.length === 0;
  const sideChat = parseSideChatCommand(text);
  if (target === "queued-edit" && sideChat) return { type: "queued-side-chat" } as const;
  if (
    commands.offersUsageLimits &&
    input.attachmentCount === 0 &&
    reply === undefined &&
    isUsageLimitsCommand(text)
  ) {
    return { type: "usage-limits" } as const;
  }
  if (commands.handlesFork && holdsNothingElse && isForkComposerCommand(text)) {
    return { type: "fork" } as const;
  }
  if (target === "queued-edit") return { type: "queued-edit" } as const;
  if (target === "thread") {
    if (sideChat) {
      return {
        type: "side-chat",
        empty: sideChat.prompt === "" && holdsNothingElse && input.reviewCommentCount === 0,
        outgoing: withLeadingReply(sideChat.prompt, records, reply),
      } as const;
    }
    if (commands.offersFreshSession && holdsNothingElse && isClearComposerCommand(text)) {
      return { type: "fresh-session" } as const;
    }
    const feedback =
      commands.codexFeedback && input.attachmentCount === 0
        ? parseCodexFeedbackCommand(text)
        : null;
    if (feedback) return { type: "feedback", reason: feedback } as const;
  }
  return { type: "message", outgoing } as const;
}
