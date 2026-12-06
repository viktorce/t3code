import type { ComposerContextRecord, ResponseContextRecord } from "@t3tools/contracts";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import {
  collectComposerContextReferences,
  isResponseContextRecord,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";

// Anything markdown would draw differently from plain text: inline syntax, links and bare URLs,
// mail addresses, model mentions, list items, setext underlines and rules, indented code.
const MARKDOWN_HINT =
  /[`*_~[\]<>#|\\$&@]|:\/\/|www\.|model:|^[ \t]*(?:[-+]|\d+[.)])[ \t]|^[ \t]*[-=]+[ \t]*$|^(?: {4}|\t)/im;
const MARKDOWN_SYNTAX = /[\\`*_~[\]<>#|&$]/g;
// A label is literal text, so one that opens like a list item (`1. `, `- `) has that marker escaped.
const LIST_MARKER = /^(\s*)(?:(\d+)([.)])|([-+]))(?=\s)/;
// A `$skill` mention under any currency sign, as apps/mobile recognises them.
const SKILL_MENTION = /\p{Sc}[A-Za-z0-9]/u;
const MAX_CACHED = 256;

const cache = new Map<string, string>();

/**
 * A user message as the markdown its bubble renders, or null when plain text draws the same and
 * the bubble keeps its cheaper text node. `source` is the message's text and `shown` what the
 * bubble shows as plain text; context references read as their labels in both. The typed line
 * breaks stay as written: the bubble's view keeps them (`preserveSoftBreaks`).
 */
export function userMessageMarkdown(source: string, shown: string): string | null {
  if (!MARKDOWN_HINT.test(shown) && !SKILL_MENTION.test(shown)) return null;
  let markdown = cache.get(source);
  if (markdown === undefined) {
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    markdown = assistantCitationsToPlainText(
      replaceComposerContextReferences(source, (reference) =>
        (reference.label || reference.kind)
          .replace(MARKDOWN_SYNTAX, "\\$&")
          .replace(LIST_MARKER, (_, space: string, digits = "", dot = "", bullet = "") =>
            bullet === "" ? `${space}${digits}\\${dot}` : `${space}\\${bullet}`,
          ),
      ),
    )
      // Leading blank lines go, but not the indent that makes a first line code.
      .replace(/^(?:[ \t]*\n)+/, "")
      .trimEnd();
    cache.set(source, markdown);
  }
  return markdown;
}

/** A reply reference that opens a sent message, taken out so the bubble draws it above the text. */
export function splitLeadingReply(
  text: string,
  records: ReadonlyArray<ComposerContextRecord> | undefined,
): { readonly replyTo?: ResponseContextRecord; readonly text: string } {
  const responses = records?.filter(isResponseContextRecord) ?? [];
  if (responses.length === 0) return { text };
  const first = collectComposerContextReferences(text)[0];
  if (first?.start !== 0) return { text };
  const replyTo = responses.find((record) => record.contextId === first.contextId);
  if (!replyTo) return { text };
  // `withReplyReference` joins the reference to the text with one space.
  const rest = text.slice(first.end);
  return { replyTo, text: rest.startsWith(" ") ? rest.slice(1) : rest };
}
