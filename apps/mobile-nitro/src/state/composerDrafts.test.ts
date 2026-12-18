import { EnvironmentId, MessageId, ProjectId, ThreadId, TurnItemId } from "@t3tools/contracts";
import {
  formatComposerContextReference,
  responseContextRecord,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const files = vi.hoisted(() => ({
  written: [] as string[],
  read: vi.fn(async (_name: string): Promise<string | undefined> => undefined),
}));
const { writeCacheFile, removeCacheFiles, environmentClears } = vi.hoisted(() => ({
  removeCacheFiles: vi.fn(async (_path: string) => {}),
  writeCacheFile: vi.fn(async (_name: string, contents: string) => {
    files.written.push(contents);
  }),
  environmentClears: [] as Array<(environmentId: string) => Promise<void> | void>,
}));

vi.mock("../connection/environmentOwnedData.ts", () => ({
  clearWhenEnvironmentRemoved: (clear: (environmentId: string) => Promise<void> | void) =>
    environmentClears.push(clear),
}));

vi.mock("../platform/native.ts", () => ({
  t3Platform: () => ({
    readCacheFile: files.read,
    writeCacheFile,
    removeCacheFiles,
  }),
}));
vi.mock("./registry.ts", () => ({ appAtomRegistry: AtomRegistry.make() }));

import {
  addComposerDraftRecord,
  clearComposerDraft,
  composerDraftContext,
  finishComposerDraftReply,
  flushComposerDrafts,
  forgetNewChatTarget,
  readComposerDraft,
  restoreComposerDraft,
  restoreComposerDraftReply,
  setComposerDraftReplyTo,
  setComposerDraftText,
  setNewChatTarget,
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

const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

// Every test runs on fake timers so no 300 ms save from one test writes during another.
beforeEach(() => {
  vi.useFakeTimers();
  files.written.length = 0;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("sends the renamed thread's record for a chip written before the rename", () => {
  const before = threadContextRecord(ref, "Old title");
  addComposerDraftRecord("renamed", before);
  const text = `see ${formatComposerContextReference(before)}`;

  const after = threadContextRecord(ref, "New title");
  addComposerDraftRecord("renamed", after);

  expect(composerDraftContext("renamed", text)).toEqual([after]);
});

it("does not send a record whose chip sits inside a fenced code block", () => {
  const record = threadContextRecord(ref, "Title");
  addComposerDraftRecord("fenced", record);
  const text = `\`\`\`\n${formatComposerContextReference(record)}\n\`\`\``;

  expect(composerDraftContext("fenced", text)).toEqual([]);
});

it("keeps a pending reply through a cleared draft and puts back one a failed send carried", () => {
  const first = reply("m1");
  setComposerDraftText("keeps", "why?");
  setComposerDraftReplyTo("keeps", first);
  clearComposerDraft("keeps");
  expect(readComposerDraft("keeps")).toEqual({ text: "", records: [], replyTo: first });

  finishComposerDraftReply("keeps", first);
  expect(readComposerDraft("keeps").replyTo).toBeUndefined();
  restoreComposerDraftReply("keeps", first);
  expect(readComposerDraft("keeps").replyTo).toBe(first);

  const second = reply("m2");
  setComposerDraftReplyTo("keeps", second);
  finishComposerDraftReply("keeps", first);
  restoreComposerDraftReply("keeps", first);
  expect(readComposerDraft("keeps").replyTo).toBe(second);
});

it("keeps the saved text and records under a reply chosen before they load", async () => {
  let finishRead = (_raw: string) => {};
  files.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  vi.resetModules();
  const drafts = await import("./composerDrafts.ts");
  const mention = reply("m5");
  const text = `${formatComposerContextReference(mention)} why?`;
  const pending = reply("m6");
  drafts.setComposerDraftReplyTo("early", pending);
  finishRead(
    JSON.stringify({
      version: 1,
      drafts: { early: { text, context: { version: 1, records: [mention] } } },
    }),
  );
  await drafts.waitForComposerDraftsLoaded();
  expect(drafts.readComposerDraft("early")).toEqual({ text, records: [mention], replyTo: pending });
  await vi.runAllTimersAsync();
  expect(JSON.parse(files.written.at(-1)!).drafts.early).toEqual({
    text,
    context: { version: 1, records: [mention] },
    replyTo: pending,
  });
});

it("saves a draft that holds only a reply", async () => {
  const pending = reply("m3");
  setComposerDraftReplyTo("saved", pending);
  await vi.runAllTimersAsync();
  expect(JSON.parse(files.written.at(-1)!).drafts.saved).toEqual({ text: "", replyTo: pending });
});

it("keeps the follow-up typed while a failed send was pending", () => {
  setComposerDraftText("pending", "Check the build");
  clearComposerDraft("pending");
  setComposerDraftText("pending", "Also check the logs");

  restoreComposerDraft("pending", "Check the build", []);

  expect(readComposerDraft("pending").text).toBe("Check the build\n\nAlso check the logs");
});

it("returns an edit left open at quit to its thread's composer only when that is empty", async () => {
  files.read.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      drafts: {
        "env:idle~queued-edit~run-1": {
          text: "Unsaved edit [notes.txt](t3-context://v1/file/att-1)",
        },
        "env:typing": { text: "Unsent draft" },
        "env:typing~queued-edit~run-2": { text: "Other unsaved edit" },
      },
    }),
  );
  vi.resetModules();
  const drafts = await import("./composerDrafts.ts");
  await drafts.waitForComposerDraftsLoaded();

  // The queued message keeps its attachment, so its chip stays behind.
  expect(drafts.readComposerDraft("env:idle").text).toBe("Unsaved edit ");
  expect(drafts.readComposerDraft("env:idle~queued-edit~run-1").text).toBe("");
  expect(drafts.readComposerDraft("env:typing").text).toBe("Unsent draft");
  expect(drafts.readComposerDraft("env:typing~queued-edit~run-2").text).toBe("");
});

it("keeps a thread's pending reply over an edit left open at quit", async () => {
  let finishRead = (_raw: string) => {};
  files.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  vi.resetModules();
  const drafts = await import("./composerDrafts.ts");
  const saved = reply("m7");
  const chosen = reply("m8");
  drafts.setComposerDraftReplyTo("env:chosen", chosen);
  finishRead(
    JSON.stringify({
      version: 1,
      drafts: {
        "env:saved": { text: "", replyTo: saved },
        "env:saved~queued-edit~run-1": { text: "Unsaved edit" },
        "env:chosen~queued-edit~run-2": { text: "Other unsaved edit" },
      },
    }),
  );
  await drafts.waitForComposerDraftsLoaded();

  expect(drafts.readComposerDraft("env:saved")).toEqual({ text: "", records: [], replyTo: saved });
  expect(drafts.readComposerDraft("env:saved~queued-edit~run-1").text).toBe("");
  expect(drafts.readComposerDraft("env:chosen")).toEqual({
    text: "",
    records: [],
    replyTo: chosen,
  });
  expect(drafts.readComposerDraft("env:chosen~queued-edit~run-2").text).toBe("");
});

it("keeps a new chat's target under a reply and a reply under a forgotten target", () => {
  const target = {
    environmentId: EnvironmentId.make("env"),
    threadId: ThreadId.make("new-chat"),
    projectId: ProjectId.make("project"),
    workspaceMode: null,
    baseBranch: null,
    startFromOrigin: null,
    repositories: null,
  };
  const pending = reply("m9");
  setNewChatTarget(target, { attachments: [] });
  setComposerDraftReplyTo("env:new-chat", pending);
  expect(readComposerDraft("env:new-chat")).toEqual({
    text: "",
    records: [],
    newChat: target,
    newChatPicks: { attachments: [] },
    replyTo: pending,
  });

  forgetNewChatTarget("env:new-chat");
  expect(readComposerDraft("env:new-chat")).toEqual({ text: "", records: [], replyTo: pending });
});

it("writes an edit at once when the app leaves the foreground", async () => {
  setComposerDraftText("env:backgrounded", "Pasted just now");
  await flushComposerDrafts();
  expect(writeCacheFile.mock.lastCall?.[1]).toContain("Pasted just now");
});

it("drops a removed environment's unsent new chat, picks and files included", async () => {
  const target = {
    environmentId: EnvironmentId.make("removed"),
    threadId: ThreadId.make("unsent"),
    projectId: ProjectId.make("project"),
    workspaceMode: null,
    baseBranch: null,
    startFromOrigin: null,
    repositories: null,
  };
  const photo = {
    id: "photo",
    path: "composer-attachments/photo.png",
    name: "photo.png",
    mimeType: "image/png",
    sizeBytes: 10,
    kind: "image" as const,
    width: 1,
    height: 1,
    thumbnailPath: "composer-attachments/thumbnail.png",
  };
  setNewChatTarget(target, { attachments: [photo] });
  await flushComposerDrafts();
  expect(writeCacheFile.mock.lastCall?.[1]).toContain("removed:unsent");

  for (const clear of environmentClears) await clear("removed");
  await flushComposerDrafts();
  expect(removeCacheFiles).toHaveBeenCalledWith(photo.path);
  expect(removeCacheFiles).toHaveBeenCalledWith(photo.thumbnailPath);
  expect(readComposerDraft("removed:unsent")).toEqual({ text: "", records: [] });
  expect(writeCacheFile.mock.lastCall?.[1]).not.toContain("removed:unsent");
});
