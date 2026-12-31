import type { Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { captureAssistantTextOpening } from "./assistantCitations.ts";
import { renderCodexDirectivesForCopy } from "./codexMarkdownDirectives.ts";
import { blankCodexQuestionFences } from "./codexQuestionBlocks.ts";
import { markdownMathRanges } from "./markdownMath.ts";

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

/** The text a reader sees in markdown: no images, HTML tags or mermaid. */
export function markdownRenderedText(
  markdown: string,
  parse: (markdown: string) => Root = (source) => parser.parse(source),
): string {
  // Formulas leave the source while it is parsed, so `_` and `\` in TeX are not read as markdown.
  const formulas = markdownMathRanges(markdown);
  let marker = "\ue000t3math";
  while (markdown.includes(marker)) marker += "_";
  let cursor = 0;
  let prose = "";
  for (const [index, formula] of formulas.entries()) {
    prose += `${markdown.slice(cursor, formula.start)}${marker}${index}\ue001`;
    cursor = formula.end;
  }
  prose += markdown.slice(cursor);
  const token = new RegExp(`${marker}(\\d+)\ue001`, "g");
  const restoreMath = (value: string) =>
    value.replace(token, (match, index: string) => {
      const formula = formulas[Number(index)];
      // Character references can spell a token that stands for no formula.
      if (!formula) return match;
      const tex = formula.tex.trim();
      return formula.display ? `\\[\n${tex}\n\\]` : `\\(${tex}\\)`;
    });

  const render = (node: Root | RootContent): string => {
    if (
      node.type === "definition" ||
      node.type === "image" ||
      node.type === "imageReference" ||
      (node.type === "code" && node.lang?.toLowerCase() === "mermaid")
    )
      return "";
    if (node.type === "html") {
      // An inline tag is a node of its own; a block holds its text too.
      return /^<br\b[^>]*>$/i.test(node.value)
        ? "\n"
        : restoreMath(node.value.replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, " ").trim());
    }
    if ("value" in node) return restoreMath(node.value);
    if ("children" in node) {
      const inline =
        node.type === "paragraph" ||
        node.type === "heading" ||
        node.type === "link" ||
        node.type === "linkReference" ||
        node.type === "emphasis" ||
        node.type === "strong" ||
        node.type === "delete" ||
        node.type === "tableCell";
      const parts = node.children.map(render);
      return inline
        ? parts.join("")
        : parts.filter((text) => text.trim()).join(node.type === "tableRow" ? " " : "\n");
    }
    return node.type === "break" ? "\n" : "";
  };
  return render(parse(prose));
}

/**
 * A reply's opening of a response, read as rendered text. Markdown with none reads as written,
 * without a Codex question's `:::` lines.
 */
export function captureAssistantMarkdownOpening(markdown: string) {
  const shown = blankCodexQuestionFences(markdown);
  const rendered = markdownRenderedText(renderCodexDirectivesForCopy(shown));
  return captureAssistantTextOpening(rendered.trim() ? rendered : shown);
}
