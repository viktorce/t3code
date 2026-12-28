import { expect, it } from "vite-plus/test";

import { captureAssistantMarkdownOpening } from "./markdownRenderedText.ts";

const opening = (text: string) => ({ text, start: 0, end: text.length, prefix: "", suffix: "" });

it("opens a reply with the response as rendered", () => {
  expect(captureAssistantMarkdownOpening("## **Summary**\n\nFirst line")).toEqual(
    opening("Summary\nFirst line"),
  );
  // Fence titles are labels, not response text.
  expect(
    captureAssistantMarkdownOpening('```text title="output.txt"\nhello\n```\n\nDone.'),
  ).toEqual(opening("hello\nDone."));
});

it.each([
  [
    "formulas",
    "Let $x_1 + y_1$ be **it**.\n\n$$\n\\sum_i x_i\n$$",
    "Let \\(x_1 + y_1\\) be it.\n\\[\n\\sum_i x_i\n\\]",
  ],
  ["prices", "Prices are $5-$10.", "Prices are $5-$10."],
  ["a formula before a digit", "\\(x\\)2", "\\(x\\)2"],
  [
    "character references that spell a formula's stand-in",
    "\\(x\\) &#xe000;t3math7&#xe001;",
    "\\(x\\) \ue000t3math7\ue001",
  ],
  ["line breaks and inline tags", "one<br>two <b>three</b>four `<br>`", "one\ntwo threefour <br>"],
  [
    "HTML blocks",
    "<details>\n<summary>More</summary>\n\nHidden **body**\n\n</details>",
    "More\nHidden body",
  ],
  [
    "a mixed-case mermaid fence",
    "Before.\n\n```Mermaid\ngraph TD\n```\n\nAfter.",
    "Before.\nAfter.",
  ],
  ["table rows", "| Step | Time |\n|---|---|\n| Build | **2s** |", "Step Time\nBuild 2s"],
  [
    "Codex directives",
    'See :codex-file-citation{path="outputs/report.xlsx" purpose="output"} now.',
    "See report.xlsx now.",
  ],
  [
    "an artifact template card",
    'Use this.\n\n::artifact-template{skill_name="artifact-template-budget" skill_directory="/Users/test/.codex/skills/artifact-template-budget" display_name="Budget" artifact_kind="document"}',
    "Use this.\nBudget (Document template)",
  ],
  [
    "a Codex question",
    "I recommend weekly.\n:::question_for_user{recommend=1}\n\n### How often?\n\n:::",
    "I recommend weekly.\nHow often?",
  ],
])("reads %s as shown", (_, markdown, text) => {
  expect(captureAssistantMarkdownOpening(markdown)).toEqual(opening(text));
});

it.each(["![diagram](chart.png)", "```mermaid\ngraph TD\n```", "<!-- never closed"])(
  "falls back to the markdown when nothing renders as text: %s",
  (markdown) => {
    expect(captureAssistantMarkdownOpening(markdown)).toEqual(opening(markdown));
  },
);

it("falls back to the text without Codex question lines when nothing renders as text", () => {
  expect(
    captureAssistantMarkdownOpening(
      ":::question_for_user{recommend=1}\n\n![diagram](chart.png)\n\n:::",
    ),
  ).toMatchObject({ text: "![diagram](chart.png)" });
});

it("has no opening for a blank response", () => {
  expect(captureAssistantMarkdownOpening("   ")).toBeNull();
});
