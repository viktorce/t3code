import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts";
import {
  formatComposerContextReference,
  responseContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { splitLeadingReply, userMessageMarkdown } from "./userMessageText.ts";

const markdown = (text: string) => userMessageMarkdown(text, text);

describe("userMessageMarkdown", () => {
  it("leaves text without links or markdown to the plain text node", () => {
    expect(markdown("fix the build, then run it again\n\nthanks")).toBeNull();
  });

  it("renders links, bare URLs and file code spans as markdown", () => {
    expect(markdown("see https://example.com/a")).toBe("see https://example.com/a");
    expect(markdown("open `src/app.ts`")).toBe("open `src/app.ts`");
    expect(markdown("[docs](https://example.com)")).toBe("[docs](https://example.com)");
  });

  it("shows a context reference as its label, not as markdown", () => {
    const source = "look at [a_b*.ts](t3-context://v1/mention/ctx1) and https://example.com";
    expect(userMessageMarkdown(source, "look at a_b*.ts and https://example.com")).toBe(
      "look at a\\_b\\*.ts and https://example.com",
    );
  });
});

describe("splitLeadingReply", () => {
  it("takes a leading reply out of the text and leaves a later one in place", () => {
    const reply = responseContextRecord({
      citation: {
        version: 1,
        environmentId: EnvironmentId.make("env"),
        threadId: ThreadId.make("thread"),
        messageId: MessageId.make("message"),
        text: "The build fails because the cache is stale.",
        start: 0,
        end: 43,
        prefix: "",
        suffix: "",
      },
      itemId: TurnItemId.make("item"),
      subagents: [],
    });
    const reference = formatComposerContextReference(reply);
    expect(splitLeadingReply(`${reference} why?`, [reply])).toEqual({
      replyTo: reply,
      text: "why?",
    });
    expect(splitLeadingReply(`${reference}     run()\nas ${reference} said`, [reply])).toEqual({
      replyTo: reply,
      text: `    run()\nas ${reference} said`,
    });
    expect(splitLeadingReply(`why ${reference}?`, [reply])).toEqual({
      text: `why ${reference}?`,
    });
  });
});
