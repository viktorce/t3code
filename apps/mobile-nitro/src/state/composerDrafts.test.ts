import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  formatComposerContextReference,
  responseContextRecord,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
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
  randomUUID: () => "00000000-0000-4000-8000-000000000001",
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
  keepUnsentMessage,
  moveComposerDraft,
  readComposerDraft,
  restoreComposerDraft,
  setComposerDraftReplyTo,
  setComposerDraftText,
  setNewChatTarget,
  waitForComposerDraftsLoaded,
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

const savedNewChat = (text: string, id: string) => ({
  text,
  newChatPicks: {
    modelSelection: { instanceId: "codex", model: id },
    attachments: [
      {
        id,
        kind: "file",
        path: `composer-attachments/${id}.txt`,
        name: `${id}.txt`,
        mimeType: "text/plain",
        sizeBytes: 1,
        width: 0,
        height: 0,
        thumbnailPath: "",
      },
    ],
  },
});
const unreadableDraft = { text: "Saved by another build", context: { version: 999 } };

files.read.mockImplementation(async () =>
  JSON.stringify({
    version: 1,
    unreadableDrafts: [{ key: "recovered:chat", draft: savedNewChat("Recovered", "old") }],
    drafts: {
      "recovered:chat": savedNewChat("Typed since", "new"),
      "env:typing": { text: "Unsent draft" },
      "unread:thread": unreadableDraft,
    },
  }),
);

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
  restoreComposerDraft("keeps", "", [], first);
  expect(readComposerDraft("keeps")).toEqual({ text: "", records: [], replyTo: first });

  const second = reply("m2");
  setComposerDraftReplyTo("keeps", second);
  finishComposerDraftReply("keeps", first);
  restoreComposerDraft("keeps", "", [], first);
  expect(readComposerDraft("keeps")).toEqual({
    text: formatComposerContextReference(first),
    records: [first],
    replyTo: second,
  });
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

it("keeps a failed send's reply in its text when another was chosen since", () => {
  const sent = reply("m16");
  const chosen = reply("m17");
  restoreComposerDraft("failed", "why?", [], sent);
  expect(readComposerDraft("failed")).toEqual({ text: "why?", records: [], replyTo: sent });

  setComposerDraftText("failed", "and this?");
  setComposerDraftReplyTo("failed", chosen);
  restoreComposerDraft("failed", "why?", [], sent);
  expect(readComposerDraft("failed")).toEqual({
    text: `${formatComposerContextReference(sent)} why?\n\nand this?`,
    records: [sent],
    replyTo: chosen,
  });
});

it.each([
  ["/side why?", (chip: string) => `/side ${chip} why?`],
  ["/side", (chip: string) => `/side ${chip}`],
  ["/btw why?", (chip: string) => `/btw ${chip} why?`],
  ["/side\nwhy?", (chip: string) => `/side ${chip} why?`],
  ["/btw /btw why?", (chip: string) => `/btw /btw ${chip} why?`],
  ["/side why? ", (chip: string) => `/side ${chip} why?`],
  ["  /btw why?  ", (chip: string) => `/btw ${chip} why?`],
])("keeps a side chat's command ahead of an inlined reply: %j", (text, restored) => {
  const sent = reply("m20");
  const chosen = reply("m21");
  const expected = {
    text: restored(formatComposerContextReference(sent)),
    records: [sent],
    replyTo: chosen,
  };
  const failed = `side:${text}`;
  setComposerDraftReplyTo(failed, chosen);
  restoreComposerDraft(failed, text, [], sent);
  expect(readComposerDraft(failed)).toEqual(expected);

  // An answered approval or empty send returns only its reply; spaces arrive only when
  // load() merges a recovered draft under a key that already has one.
  for (const blank of ["", "   "]) {
    const typed = `typed:${blank.length}:${text}`;
    setComposerDraftText(typed, `${text} `);
    setComposerDraftReplyTo(typed, chosen);
    restoreComposerDraft(typed, blank, [], sent);
    expect(readComposerDraft(typed)).toEqual(expected);
  }
});

it("returns an edit left open at quit to its thread's composer only when that is empty", async () => {
  files.read.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      drafts: {
        "env:idle~queued-edit~run-1": {
          text: "Unsaved edit [notes.txt](t3-context://v1/file/att-1)",
        },
        "env:stale": {
          text: "",
          context: { version: 1, records: [threadContextRecord(ref, "Build")] },
        },
        "env:stale~queued-edit~run-3": { text: "Recovered over a deleted mention" },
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
  expect(drafts.readComposerDraft("env:stale").text).toBe("Recovered over a deleted mention");
  expect(drafts.readComposerDraft("env:typing").text).toBe("Unsent draft");
  expect(drafts.readComposerDraft("env:typing~queued-edit~run-2").text).toBe("");
});

it("moves an edit's reply with it and leaves none behind", async () => {
  const pending = reply("m10");
  setComposerDraftText("env:moved~queued-edit~run-1", "why?");
  setComposerDraftReplyTo("env:moved~queued-edit~run-1", pending);
  moveComposerDraft("env:moved~queued-edit~run-1", "env:moved");
  expect(readComposerDraft("env:moved")).toEqual({ text: "why?", records: [], replyTo: pending });
  expect(readComposerDraft("env:moved~queued-edit~run-1")).toEqual({ text: "", records: [] });
  await vi.runAllTimersAsync();
  expect(JSON.parse(files.written.at(-1)!).drafts).not.toHaveProperty(
    "env:moved~queued-edit~run-1",
  );
});

it("returns the reply of an edit left open at quit to an empty thread draft", async () => {
  const pending = reply("m11");
  files.read.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      drafts: {
        "env:quit~queued-edit~run-1": { text: "why?", replyTo: pending },
        "env:cleared~queued-edit~run-2": { text: "", replyTo: pending },
      },
    }),
  );
  vi.resetModules();
  const drafts = await import("./composerDrafts.ts");
  await drafts.waitForComposerDraftsLoaded();
  expect(drafts.readComposerDraft("env:quit")).toEqual({
    text: "why?",
    records: [],
    replyTo: pending,
  });
  // The queued message still has the reply of an edit that was cleared.
  expect(drafts.readComposerDraft("env:cleared")).toEqual({ text: "", records: [] });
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

it("merges a draft it can read again into the new chat typed since, files included", async () => {
  await waitForComposerDraftsLoaded();
  expect(readComposerDraft("recovered:chat")).toMatchObject({
    text: "Recovered\n\nTyped since",
    newChatPicks: {
      modelSelection: { model: "new" },
      attachments: [{ id: "new" }, { id: "old" }],
    },
  });
});

it("keeps both replies when a draft it can read again joins the one typed since", async () => {
  const sent = reply("m22");
  const chosen = reply("m23");
  files.read.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      unreadableDrafts: [
        { key: "env:replied", draft: { text: "why?", replyTo: sent } },
        { key: "env:plain", draft: { text: "why?", replyTo: sent } },
        { key: "env:unread", draft: unreadableDraft },
      ],
      drafts: {
        "env:replied": { text: "and this?", replyTo: chosen },
        "env:plain": { text: "and this?" },
        "env:reply-only": { text: "", replyTo: chosen },
      },
    }),
  );
  vi.resetModules();
  const drafts = await import("./composerDrafts.ts");
  await drafts.waitForComposerDraftsLoaded();
  expect(drafts.readComposerDraft("env:replied")).toEqual({
    text: `${formatComposerContextReference(sent)} why?\n\nand this?`,
    records: [sent],
    replyTo: chosen,
  });
  expect(drafts.readComposerDraft("env:plain")).toEqual({
    text: "why?\n\nand this?",
    records: [],
    replyTo: sent,
  });

  drafts.setComposerDraftText("env:other", "Save");
  await drafts.flushComposerDrafts();
  expect(JSON.parse(files.written.at(-1)!)).toMatchObject({
    drafts: { "env:reply-only": { text: "", replyTo: chosen } },
    unreadableDrafts: [{ key: "env:unread", draft: unreadableDraft }],
  });
});

it("keeps a draft it cannot read beside the one typed since, until its environment goes", async () => {
  const savedDocument = async () => {
    await flushComposerDrafts();
    return JSON.parse(writeCacheFile.mock.lastCall![1]);
  };
  setComposerDraftText("unread:thread", "Typed over it");
  expect(await savedDocument()).toMatchObject({
    drafts: { "env:typing": { text: "Unsent draft" }, "unread:thread": { text: "Typed over it" } },
    unreadableDrafts: [{ key: "unread:thread", draft: unreadableDraft }],
  });

  for (const clear of environmentClears) await clear("unread");
  expect((await savedDocument()).unreadableDrafts).toBeUndefined();
});

it("keeps sent messages in the file, ahead of the next text, until they have left", async () => {
  const savedText = async () => {
    await flushComposerDrafts();
    return JSON.parse(writeCacheFile.mock.lastCall![1]).drafts["env:sending"].text;
  };
  setComposerDraftText("env:sending", "Fix the login");
  const firstSent = keepUnsentMessage("env:sending", "Fix the login", []);
  clearComposerDraft("env:sending");
  expect(await savedText()).toBe("Fix the login");

  const secondSent = keepUnsentMessage("env:sending", "Fix the logout", []);
  setComposerDraftText("env:sending", "Update the docs");
  expect(await savedText()).toBe("Fix the login\n\nFix the logout\n\nUpdate the docs");

  firstSent();
  secondSent();
  expect(await savedText()).toBe("Update the docs");
});

it("keeps a sent message's reply in the file until it has left", async () => {
  const pending = reply("m12");
  const sent = keepUnsentMessage("env:replying", "why?", [], pending);
  await flushComposerDrafts();
  expect(JSON.parse(files.written.at(-1)!).drafts["env:replying"]).toEqual({
    text: "why?",
    replyTo: pending,
  });
  sent();
  await flushComposerDrafts();
  expect(JSON.parse(files.written.at(-1)!).drafts).not.toHaveProperty("env:replying");
});

it("reloads an unsent message's reply beside the one chosen since", async () => {
  const sent = reply("m18");
  const chosen = reply("m19");
  setComposerDraftText("env:offline", "and this?");
  setComposerDraftReplyTo("env:offline", chosen);
  const release = keepUnsentMessage("env:offline", "why?", [], sent);
  await flushComposerDrafts();
  release();

  files.read.mockResolvedValueOnce(files.written.at(-1));
  vi.resetModules();
  const drafts = await import("./composerDrafts.ts");
  await drafts.waitForComposerDraftsLoaded();
  expect(drafts.readComposerDraft("env:offline")).toEqual({
    text: `${formatComposerContextReference(sent)} why?\n\nand this?`,
    records: [sent],
    replyTo: chosen,
  });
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
  keepUnsentMessage("removed:waiting", "Fix the login", []);
  await flushComposerDrafts();
  expect(writeCacheFile.mock.lastCall?.[1]).toContain("removed:unsent");
  expect(writeCacheFile.mock.lastCall?.[1]).toContain("removed:waiting");

  for (const clear of environmentClears) await clear("removed");
  await flushComposerDrafts();
  expect(removeCacheFiles).toHaveBeenCalledWith(photo.path);
  expect(removeCacheFiles).toHaveBeenCalledWith(photo.thumbnailPath);
  expect(readComposerDraft("removed:unsent")).toEqual({ text: "", records: [] });
  expect(writeCacheFile.mock.lastCall?.[1]).not.toContain("removed:");
});

vi.mock("../features/notifications/pushRegistration.ts", () => ({}));
vi.mock("../features/voice/voiceSession.ts", () => ({ globalVoiceSession: { cancel: vi.fn() } }));
vi.mock("../i18n/messages.ts", () => ({}));
vi.mock("./environments.ts", () => ({
  environmentCatalog: {
    catalogValueAtom: Atom.make({ entries: new Map([["destination", { enabled: true }]]) }),
  },
}));
vi.mock("./composerAttachments.ts", () => ({
  draftAttachmentKeysAtom: Atom.make([]),
  clearDraftAttachments: vi.fn(),
  moveDraftAttachments: vi.fn(),
  readDraftAttachments: () => [],
}));
vi.mock("./threads.ts", () => ({
  environmentThreadShells: {
    threadRefsAtom: Atom.make([ref]),
    quietThreadShellAtom: () => shell,
  },
  threadEnvironment: { snapshotAtom: () => Atom.make(null) },
  environmentThreadDetails: {
    statusAtom: () => Atom.make("live"),
    quietThreadAtom: () => detail,
  },
}));

const runId = RunId.make("queued");
const detail = Atom.make({ projection: { runs: [{ id: runId, status: "queued" }] } }).pipe(
  Atom.keepAlive,
);

// Loading these inside a test would count their whole module graph against its timeout.
const { appAtomRegistry } = await import("./registry.ts");
const { beginQueuedRunEdit, composerDraftKey, installMovedThreadDrafts } =
  await import("./threadRun.ts");
const {
  addReviewComment,
  pendingReviewCommentsAtom,
  takeReviewComments,
  waitForReviewCommentsLoaded,
} = await import("./reviewComments.ts");

it("keeps a queued message's existing mention when the run starts during the edit", () => {
  const record = threadContextRecord({ ...ref, threadId: ThreadId.make("other") }, "Release");
  const text = `Read ${formatComposerContextReference(record)}`;
  const target = { ...ref, threadId: ThreadId.make("queued-thread") };
  const threadKey = composerDraftKey(target);
  beginQueuedRunEdit(target, {
    runId,
    messageId: MessageId.make("message"),
    originalText: text,
    existingAttachments: [],
    context: { version: 1, records: [record] },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    followsThreadSelection: true,
  });
  const revised = `${text} and summarize`;
  setComposerDraftText(composerDraftKey(target), revised);
  appAtomRegistry.set(detail, { projection: { runs: [{ id: runId, status: "running" }] } });

  expect(composerDraftKey(target)).toBe(threadKey);
  expect(readComposerDraft(threadKey).text).toBe(revised);
  expect(composerDraftContext(threadKey, revised)).toEqual([record]);
});

it("edits a queued message's reply apart from its text and recovers a cancelled one", () => {
  const original = reply("m13");
  const target = { ...ref, threadId: ThreadId.make("queued-reply") };
  const threadKey = composerDraftKey(target);
  const begin = () => {
    appAtomRegistry.set(detail, { projection: { runs: [{ id: runId, status: "queued" }] } });
    beginQueuedRunEdit(target, {
      runId,
      messageId: MessageId.make("message"),
      originalText: `${formatComposerContextReference(original)} why?`,
      existingAttachments: [],
      context: { version: 1, records: [original] },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      followsThreadSelection: true,
    });
    expect(readComposerDraft(composerDraftKey(target))).toEqual({
      text: "why?",
      records: [],
      replyTo: original,
    });
  };
  const start = () =>
    appAtomRegistry.set(detail, { projection: { runs: [{ id: runId, status: "running" }] } });

  begin();
  start();
  expect(readComposerDraft(threadKey)).toEqual({ text: "", records: [] });

  // A reply pending on the thread is unsent work, so the changed edit is dropped.
  const pending = reply("m14");
  setComposerDraftReplyTo(threadKey, pending);
  begin();
  setComposerDraftReplyTo(composerDraftKey(target), undefined);
  start();
  expect(readComposerDraft(threadKey)).toEqual({ text: "", records: [], replyTo: pending });

  setComposerDraftReplyTo(threadKey, undefined);
  begin();
  setComposerDraftReplyTo(composerDraftKey(target), undefined);
  start();
  expect(readComposerDraft(threadKey)).toEqual({ text: "why?", records: [] });

  // The started message keeps its reply, so a cleared edit leaves nothing for the thread's draft.
  clearComposerDraft(threadKey);
  begin();
  setComposerDraftText(composerDraftKey(target), "");
  start();
  expect(readComposerDraft(threadKey)).toEqual({ text: "", records: [] });
});

const shell = Atom.make<{ handoff: (typeof ref & { state: "departed" }) | null }>({
  handoff: null,
});

it("moves the unsent review note and reply with the draft to the other machine", async () => {
  await Promise.all([waitForComposerDraftsLoaded(), waitForReviewCommentsLoaded()]);
  const to = { environmentId: EnvironmentId.make("destination"), threadId: ThreadId.make("moved") };
  const stop = installMovedThreadDrafts();
  try {
    const pending = reply("m15");
    setComposerDraftText("env:thread", "Please fix this");
    setComposerDraftReplyTo("env:thread", pending);
    const target = {
      sectionId: "git:working-tree",
      sectionTitle: "Working tree",
      filePath: "src/main.ts",
      startIndex: 0,
      endIndex: 0,
      lines: [
        {
          change: "add",
          oldLineNumber: null,
          newLineNumber: 7,
          oldPosition: 7,
          newPosition: 7,
          content: "return 4;",
        },
      ],
    } as const;
    expect(addReviewComment(ref, target, "Use the retry limit")).toBe(true);
    const [note] = appAtomRegistry.get(pendingReviewCommentsAtom(ref));
    expect(note?.record.text).toBe("Use the retry limit");
    expect(appAtomRegistry.get(pendingReviewCommentsAtom(to))).toEqual([]);

    appAtomRegistry.set(shell, { handoff: { state: "departed", ...to } });
    const { text, replyTo } = readComposerDraft("destination:moved");
    expect(text).toBe("Please fix this");
    expect(replyTo).toBe(pending);
    expect(readComposerDraft("env:thread")).toEqual({ text: "", records: [] });
    const message = takeReviewComments(to, text);
    expect(message.context?.records).toEqual([note!.record]);
    expect(message.text).toContain(note!.reference);
    message.commit();
  } finally {
    stop();
  }
});
