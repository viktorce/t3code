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
  [
    "line breaks and inline tags",
    "one<br>two</br>three <b>four</b> `<br>`",
    "one\ntwo\nthree four <br>",
  ],
  ["adjacent HTML blocks", "<div>First</div><div>Second</div>", "First\nSecond"],
  ["table rows", "| Step | Time |\n|---|---|\n| Build | **2s** |", "Step Time\nBuild 2s"],
  [
    "HTML table rows",
    "<table><tr><th>Step</th><th>Time</th></tr><tr><td>Build</td><td>**2s**</td></tr></table>",
    "Step Time\nBuild 2s",
  ],
  [
    "an indented HTML table",
    "<table>\n  <tr>\n    <td>Build</td>\n    <td>**2s**</td>\n  </tr>\n</table>",
    "Build 2s",
  ],
  [
    "multiline HTML table cells",
    "<table>\n<tr>\n<th>\n  Step\n</th>\n<th>\n  Time\n</th>\n</tr>\n<tr>\n<td>\n  Build<br>all\n</td><td>2s</td>\n</tr>\n</table>",
    "Step Time\nBuild\nall 2s",
  ],
  [
    "a fold's body",
    "<details><summary>More</summary>\n\nHidden **body**\n\n</details>\n\nAfter",
    "Hidden body\nAfter",
  ],
  [
    "a fold's body without blank lines",
    "<details>\n<summary>More</summary>\nHidden **body** $a_b_c$\n</details>\n\nAfter",
    "Hidden body \\(a_b_c\\)\nAfter",
  ],
  [
    "Codex directives",
    'See :codex-file-citation{path="outputs/report.xlsx" purpose="output"} now.',
    "See report.xlsx now.",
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
  ).toEqual({
    text: "![diagram](chart.png)",
    start: 1,
    end: 22,
    prefix: " ",
    suffix: " ",
  });
});

it("has no opening for a blank response", () => {
  expect(captureAssistantMarkdownOpening("   ")).toBeNull();
});
