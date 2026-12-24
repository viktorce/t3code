import { type M, mSource } from "gt-react-native";
import { blankCodexQuestionFences } from "@t3tools/shared/codexQuestionBlocks";
import { markdownRenderedText } from "@t3tools/shared/markdownRenderedText";
import {
  captureAssistantTextOpening,
  createAssistantTextSelector,
} from "@t3tools/shared/assistantCitations";
import {
  splitCodexArtifactTemplateMarkdown,
  renderCodexInlineDirectivesAsMarkdown,
} from "@t3tools/shared/codexMarkdownDirectives";
import { splitMarkdownDetails } from "./markdownDetails";
import {
  markdownReferenceDefinitions,
  parseMarkdownDocument,
  withReferenceDefinitions,
} from "./markdownDocument";

function citationSegments(
  markdown: string,
  path = "",
  definitions = markdownReferenceDefinitions(markdown),
  m: M,
): Array<{ path: string; text: string }> {
  return splitMarkdownDetails(markdown, m).flatMap((block, index) => {
    if (block.kind === "details")
      return citationSegments(block.body, `${path}${index}/`, definitions, m);
    return splitCodexArtifactTemplateMarkdown(block.markdown).flatMap((segment, segmentIndex) =>
      segment.kind === "markdown"
        ? [
            {
              path: `${path}${index}:${segmentIndex}`,
              text: markdownRenderedText(
                renderCodexInlineDirectivesAsMarkdown(
                  withReferenceDefinitions(segment.markdown, definitions),
                ),
                parseMarkdownDocument,
              ),
            },
          ]
        : [],
    );
  });
}

function occurrences(text: string, quote: string): number[] {
  const result: number[] = [];
  for (let index = text.indexOf(quote); index !== -1; index = text.indexOf(quote, index + 1))
    result.push(index);
  return result;
}

export function collectMobileAssistantTextSelectors(
  markdown: string,
  path: string,
  text: string,
  m: M = mSource,
) {
  if (!text.trim()) return [];
  const normalize = (value: string) => value.replace(/\s+/g, " ");
  const quote = normalize(text);
  const segments = citationSegments(markdown, undefined, undefined, m).filter(
    (segment) => segment.text.trim().length > 0,
  );
  const segmentIndex = segments.findIndex((segment) => segment.path === path);
  const segment = segments[segmentIndex];
  if (!segment) return [];
  const fullText = normalize(segments.map((entry) => entry.text).join("\n"));
  const throughSegment = segments
    .slice(0, segmentIndex + 1)
    .map((entry) => entry.text)
    .join("\n");
  const offset = normalize(throughSegment).length - normalize(segment.text).length;
  const matches = occurrences(fullText, quote);
  const localMatches = occurrences(normalize(segment.text), quote);
  if (localMatches.length > 20) return [];
  return localMatches.flatMap((localStart) => {
    const start = offset + localStart;
    const index = matches.indexOf(start);
    if (index === -1) return [];
    const selector = createAssistantTextSelector(fullText, start, start + quote.length);
    return selector ? [{ selector: { ...selector, text }, index, count: matches.length }] : [];
  });
}

export function captureMobileAssistantMessageOpening(markdown: string, m: M = mSource) {
  const shown = blankCodexQuestionFences(markdown);
  const rendered = citationSegments(shown, undefined, undefined, m)
    .map((segment) => segment.text)
    .filter((text) => text.trim().length > 0)
    .join("\n");
  return captureAssistantTextOpening(rendered || shown);
}
