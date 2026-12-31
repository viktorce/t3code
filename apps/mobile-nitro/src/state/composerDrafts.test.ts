import { scopedThreadKey } from "@t3tools/client-runtime/environment";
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
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

const {
  writeDocumentFile,
  removeCacheFiles,
  keepCacheFiles,
  environmentClears,
  unreadableDraft,
  savedEditInput,
  setComposerModelSelection,
  selectThreadModel,
} = vi.hoisted(() => ({
  unreadableDraft: {
    text: "Saved by another build",
    context: { version: 999 },
    newChatPicks: {
      attachments: [
        {
          id: "unread",
          kind: "file",
          path: "composer-attachments/unread.txt",
          name: "unread.txt",
          mimeType: "text/plain",
          sizeBytes: 1,
          width: 0,
          height: 0,
          thumbnailPath: "",
        },
      ],
    },
  },
  removeCacheFiles: vi.fn(async (_path: string) => {}),
  keepCacheFiles: vi.fn(async (_paths: ReadonlyArray<string>) => {}),
  writeDocumentFile: vi.fn(async (_name: string, _contents: string) => {}),
  environmentClears: [] as Array<(environmentId: string) => Promise<void> | void>,
  savedEditInput: { current: undefined as unknown },
  setComposerModelSelection: vi.fn(),
  selectThreadModel: vi.fn(),
}));

vi.mock("../connection/environmentOwnedData.ts", () => ({
  clearWhenEnvironmentRemoved: (clear: (environmentId: string) => Promise<void> | void) =>
    environmentClears.push(clear),
}));

vi.mock("../platform/native.ts", () => ({
  randomUUID: () => "00000000-0000-4000-8000-000000000001",
  t3Platform: () => ({
    readDocumentFile: async () =>
      JSON.stringify({
        version: 1,
        unreadableDrafts: [
          { key: "recovered:chat", draft: savedNewChat("Recovered", "old") },
          { key: "env:replied", draft: { text: "why?", replyTo: sent } },
          { key: "env:plain", draft: { text: "why?", replyTo: sent } },
        ],
        drafts: {
          "recovered:chat": savedNewChat("Typed since", "new"),
          "env:idle~queued-edit~run-1": {
            text: "Unsaved edit [notes.txt](t3-context://v1/file/att-1)",
          },
          "env:stale": {
            text: "",
            context: { version: 1, records: [threadContextRecord(ref, "Build")] },
          },
          "env:stale~queued-edit~run-3": { text: "Recovered over a deleted mention" },
          "env:typing": { text: "Unsent draft" },
          "unread:thread": unreadableDraft,
          "env:typing~queued-edit~run-2": { text: "Other unsaved edit" },
          "env:replied": { text: "and this?", replyTo: chosen },
          "env:plain": { text: "and this?" },
          "env:quit~queued-edit~run-4": { text: "why?", replyTo: sent },
          "env:cleared~queued-edit~run-5": { text: "", replyTo: sent },
          "env:reply-only": { text: "", replyTo: chosen },
          "env:reply-only~queued-edit~run-6": { text: "Unsaved edit" },
        },
      }),
    writeDocumentFile,
    removeCacheFiles,
    keepCacheFiles,
  }),
}));
vi.mock("../platform/startupTrace.ts", () => ({ whenLaunchSettled: async () => {} }));
vi.mock("./registry.ts", () => ({ appAtomRegistry: AtomRegistry.make() }));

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

const sent = reply("sent");
const chosen = reply("chosen");
const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const {
  addComposerDraftRecord,
  clearComposerDraft,
  composerDraftContext,
  finishComposerDraftReply,
  flushComposerDrafts,
  forgetNewChatTarget,
  keepUnsentMessage,
  readComposerDraft,
  restoreComposerDraft,
  setComposerDraftReplyTo,
  setComposerDraftText,
  setNewChatTarget,
  waitForComposerDraftsLoaded,
} = await import("./composerDrafts.ts");

it("moves saved drafts' files out of the cache, and tries again after a failed copy", async () => {
  // Written by a build that left them in the cache, one of them in a draft this build cannot read.
  await waitForComposerDraftsLoaded();
  // One copy for the readable drafts and one for the draft this build cannot read.
  await new Promise<void>((resolve) => {
    const copied = () => keepCacheFiles.mock.calls.length >= 2 && resolve();
    keepCacheFiles.mockImplementation(async () => void queueMicrotask(copied));
    copied();
  });
  expect(keepCacheFiles.mock.calls.flatMap(([paths]) => paths).sort()).toEqual([
    "composer-attachments/new.txt",
    "composer-attachments/old.txt",
    "composer-attachments/unread.txt",
  ]);

  const target = {
    threadId: ThreadId.make("kept"),
    environmentId: EnvironmentId.make("env"),
    projectId: ProjectId.make("project"),
    workspaceMode: null,
    baseBranch: null,
    startFromOrigin: null,
    repositories: null,
  };
  keepCacheFiles.mockClear();
  keepCacheFiles.mockRejectedValueOnce(new Error("disk full"));
  const { attachments } = savedNewChat("", "picked").newChatPicks;
  for (const _attempt of ["fails", "works", "is done"]) {
    setNewChatTarget(target, { attachments: [{ ...attachments[0]!, kind: "file" }] });
    await flushComposerDrafts();
  }
  expect(keepCacheFiles.mock.calls).toEqual([
    [["composer-attachments/picked.txt"]],
    [["composer-attachments/picked.txt"]],
  ]);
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
  setComposerDraftText("keeps", "why?");
  setComposerDraftReplyTo("keeps", sent);
  clearComposerDraft("keeps");
  expect(readComposerDraft("keeps")).toEqual({ text: "", records: [], replyTo: sent });

  finishComposerDraftReply("keeps", sent);
  expect(readComposerDraft("keeps").replyTo).toBeUndefined();
  restoreComposerDraft("keeps", "why?", [], sent);
  expect(readComposerDraft("keeps")).toEqual({ text: "why?", records: [], replyTo: sent });

  setComposerDraftText("keeps", "and this?");
  setComposerDraftReplyTo("keeps", chosen);
  finishComposerDraftReply("keeps", sent);
  restoreComposerDraft("keeps", "why?", [], sent);
  expect(readComposerDraft("keeps")).toEqual({
    text: `and this?\n\n${formatComposerContextReference(sent)} why?`,
    records: [sent],
    replyTo: chosen,
  });
});

it("keeps the follow-up typed while a failed send was pending", () => {
  setComposerDraftText("pending", "Check the build");
  clearComposerDraft("pending");
  setComposerDraftText("pending", "Also check the logs");

  restoreComposerDraft("pending", "Check the build", []);

  expect(readComposerDraft("pending").text).toBe("Also check the logs\n\nCheck the build");

  setComposerDraftText("pending", "Also check the logs");
  restoreComposerDraft("pending", "/side why?", []);
  expect(readComposerDraft("pending").text).toBe("/side why?\n\nAlso check the logs");
});

it.each([
  ["/side", (chip: string) => `/side ${chip}`],
  ["/side\nwhy?", (chip: string) => `/side ${chip} why?`],
  ["  /btw why?  ", (chip: string) => `/btw ${chip} why?`],
])("keeps a side chat's command ahead of an inlined reply: %j", (text, restored) => {
  const expected = {
    text: restored(formatComposerContextReference(sent)),
    records: [sent],
    replyTo: chosen,
  };
  setComposerDraftReplyTo(`side:${text}`, chosen);
  restoreComposerDraft(`side:${text}`, text, [], sent);
  expect(readComposerDraft(`side:${text}`)).toEqual(expected);

  // An empty send returns only its reply.
  setComposerDraftText(`typed:${text}`, text);
  setComposerDraftReplyTo(`typed:${text}`, chosen);
  restoreComposerDraft(`typed:${text}`, "", [], sent);
  expect(readComposerDraft(`typed:${text}`)).toEqual(expected);
});

it("returns an edit left open at quit to its thread's composer only when that is empty", async () => {
  await waitForComposerDraftsLoaded();

  // The queued message keeps its attachment, so its chip stays behind.
  expect(readComposerDraft("env:idle").text).toBe("Unsaved edit ");
  expect(readComposerDraft("env:idle~queued-edit~run-1").text).toBe("");
  expect(readComposerDraft("env:stale").text).toBe("Recovered over a deleted mention");
  expect(readComposerDraft("env:typing").text).toBe("Unsent draft");
  expect(readComposerDraft("env:typing~queued-edit~run-2").text).toBe("");
  expect(readComposerDraft("env:quit")).toEqual({ text: "why?", records: [], replyTo: sent });
  // The queued message still has the reply of an edit that was cleared.
  expect(readComposerDraft("env:cleared")).toEqual({ text: "", records: [] });
  expect(readComposerDraft("env:reply-only")).toEqual({ text: "", records: [], replyTo: chosen });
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
  setNewChatTarget(target, { attachments: [] });
  setComposerDraftReplyTo("env:new-chat", sent);
  expect(readComposerDraft("env:new-chat")).toEqual({
    text: "",
    records: [],
    newChat: target,
    newChatPicks: { attachments: [] },
    replyTo: sent,
  });

  forgetNewChatTarget("env:new-chat");
  expect(readComposerDraft("env:new-chat")).toEqual({ text: "", records: [], replyTo: sent });
});

it("writes an edit at once when the app leaves the foreground", async () => {
  setComposerDraftText("env:backgrounded", "Pasted just now");
  await flushComposerDrafts();
  expect(writeDocumentFile.mock.lastCall?.[1]).toContain("Pasted just now");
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
  await waitForComposerDraftsLoaded();
  expect(readComposerDraft("env:replied")).toEqual({
    text: `${formatComposerContextReference(sent)} why?\n\nand this?`,
    records: [sent],
    replyTo: chosen,
  });
  expect(readComposerDraft("env:plain")).toEqual({
    text: "why?\n\nand this?",
    records: [],
    replyTo: sent,
  });
});

it("keeps a draft it cannot read beside the one typed since, until its environment goes", async () => {
  const savedDocument = async () => {
    await flushComposerDrafts();
    return JSON.parse(writeDocumentFile.mock.lastCall![1]);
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
    return JSON.parse(writeDocumentFile.mock.lastCall![1]).drafts["env:sending"].text;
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

it("saves a draft that holds only a reply, and a sent message's reply until it has left", async () => {
  const saved = async () => {
    await flushComposerDrafts();
    return JSON.parse(writeDocumentFile.mock.lastCall![1]).drafts;
  };
  setComposerDraftReplyTo("env:replying", chosen);
  const release = keepUnsentMessage("env:asking", "why?", [], sent);
  expect(await saved()).toMatchObject({
    "env:replying": { text: "", replyTo: chosen },
    "env:asking": { text: "why?", replyTo: sent },
  });
  release();
  expect(await saved()).not.toHaveProperty("env:asking");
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
  expect(writeDocumentFile.mock.lastCall?.[1]).toContain("removed:unsent");
  expect(writeDocumentFile.mock.lastCall?.[1]).toContain("removed:waiting");

  for (const clear of environmentClears) await clear("removed");
  await flushComposerDrafts();
  expect(removeCacheFiles).toHaveBeenCalledWith(photo.path);
  expect(removeCacheFiles).toHaveBeenCalledWith(photo.thumbnailPath);
  expect(readComposerDraft("removed:unsent")).toEqual({ text: "", records: [] });
  expect(writeDocumentFile.mock.lastCall?.[1]).not.toContain("removed:");
});

vi.mock("../features/notifications/pushRegistration.ts", () => ({}));
vi.mock("../features/voice/voiceSession.ts", () => ({ globalVoiceSession: { cancel: vi.fn() } }));
vi.mock("../i18n/messages.ts", () => ({ m: (message: string) => message }));
vi.mock("./environments.ts", () => ({
  environmentCatalog: {
    catalogValueAtom: Atom.make({ entries: new Map([["destination", { enabled: true }]]) }),
  },
}));
vi.mock("./composerAttachments.ts", () => ({
  attachmentImportKeysAtom: Atom.make([]),
  draftAttachmentKeysAtom: Atom.make([]),
  clearDraftAttachments: vi.fn(),
  draftImportsPending: () => false,
  draftPastePending: () => false,
  moveDraftAttachments: vi.fn(),
  moveDraftImports: vi.fn(),
  readDraftAttachments: () => [],
  uploadAttachmentsForSend: async () => ({ _tag: "Ready", references: [] }),
}));
vi.mock("./threads.ts", () => ({
  environmentThreadShells: {
    threadRefsAtom: Atom.make([ref]),
    quietThreadShellAtom: () => shell,
  },
  setComposerModelSelection,
  selectThreadModel,
  threadEnvironment: {
    snapshotAtom: () => Atom.make(null),
    resumeThreadQueue: queueCommand("resume"),
    promoteQueuedRun: queueCommand("promote"),
    editQueuedRun: {
      run: (_: unknown, { input }: { input: unknown }) =>
        Effect.sync(() => {
          savedEditInput.current = input;
        }),
    },
  },
  environmentThreadDetails: {
    queueWorkflowAtom: () => queueWorkflow,
    statusAtom: () => Atom.make("live"),
    quietThreadAtom: () => detail,
  },
}));

const runId = RunId.make("queued");
const detail = Atom.make({ projection: { runs: [{ id: runId, status: "queued" }] } }).pipe(
  Atom.keepAlive,
);

const queueWorkflow = Atom.make<object>({}).pipe(Atom.keepAlive);
const queueSends: Array<readonly [string, number]> = [];
/** Records this device's send count at the time the command goes out. */
function queueCommand(label: string) {
  return {
    label,
    run: (_registry: unknown, { input }: { input: { threadId: ThreadId } }) => {
      const key = scopedThreadKey({ ...ref, threadId: input.threadId });
      queueSends.push([label, appAtomRegistry.get(threadLocalSendsAtom(key))]);
      return Effect.interrupt;
    },
  };
}

// Loading these inside a test would count their whole module graph against its timeout.
const { appAtomRegistry } = await import("./registry.ts");
const {
  beginQueuedRunEdit,
  composerDraftKey,
  installMovedThreadDrafts,
  resumeQueue,
  saveQueuedRunEdit,
  selectComposerModel,
  sendQueuedRunNow,
} = await import("./threadRun.ts");
const { threadLocalSendsAtom } = await import("../features/thread/threadMessageJump.ts");
const {
  addReviewComment,
  pendingReviewCommentsAtom,
  takeReviewComments,
  waitForReviewCommentsLoaded,
} = await import("./reviewComments.ts");

it("counts a send from the queue before its command, as the sent row can arrive first", async () => {
  const target = { ...ref, threadId: ThreadId.make("queue-sends") };
  appAtomRegistry.set(queueWorkflow, { canSendNow: true });
  await sendQueuedRunNow(target, runId);
  appAtomRegistry.set(queueWorkflow, { canPromoteToSteer: true, activeRun: { id: "active" } });
  await sendQueuedRunNow(target, runId);
  await resumeQueue(target);
  expect(queueSends).toEqual([
    ["resume", 1],
    ["promote", 2],
    ["resume", 3],
  ]);
  // Nothing goes out, so a jump keeps holding.
  appAtomRegistry.set(queueWorkflow, {});
  await sendQueuedRunNow(target, runId);
  expect(appAtomRegistry.get(threadLocalSendsAtom(scopedThreadKey(target)))).toBe(3);
});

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
  const target = { ...ref, threadId: ThreadId.make("queued-reply") };
  const threadKey = composerDraftKey(target);
  const begin = () => {
    appAtomRegistry.set(detail, { projection: { runs: [{ id: runId, status: "queued" }] } });
    beginQueuedRunEdit(target, {
      runId,
      messageId: MessageId.make("message"),
      originalText: `${formatComposerContextReference(sent)} why?`,
      existingAttachments: [],
      context: { version: 1, records: [sent] },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      followsThreadSelection: true,
    });
    expect(readComposerDraft(composerDraftKey(target))).toEqual({
      text: "why?",
      records: [],
      replyTo: sent,
    });
  };
  const start = () =>
    appAtomRegistry.set(detail, { projection: { runs: [{ id: runId, status: "running" }] } });

  begin();
  start();
  expect(readComposerDraft(threadKey)).toEqual({ text: "", records: [] });

  // A reply pending on the thread is unsent work, so the changed edit is dropped.
  setComposerDraftReplyTo(threadKey, chosen);
  begin();
  setComposerDraftReplyTo(composerDraftKey(target), undefined);
  start();
  expect(readComposerDraft(threadKey)).toEqual({ text: "", records: [], replyTo: chosen });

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
    setComposerDraftText("env:thread", "Please fix this");
    setComposerDraftReplyTo("env:thread", sent);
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
    expect(replyTo).toBe(sent);
    expect(readComposerDraft("env:thread")).toEqual({ text: "", records: [] });
    const message = takeReviewComments(to, text);
    expect(message.context?.records).toEqual([note!.record]);
    expect(message.text).toContain(note!.reference);
    message.commit();
  } finally {
    stop();
  }
});

const threadModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const pickedModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
const beginModelEdit = (threadId: string) => {
  appAtomRegistry.set(detail, { projection: { runs: [{ id: runId, status: "queued" }] } });
  const target = { environmentId: ref.environmentId, threadId: ThreadId.make(threadId) };
  beginQueuedRunEdit(target, {
    runId,
    messageId: MessageId.make("message"),
    originalText: "original",
    existingAttachments: [],
    modelSelection: threadModel,
    followsThreadSelection: true,
  });
  return target;
};

it("saves a model picked in a queued edit on the message, not the thread", async () => {
  const target = beginModelEdit("model-save");
  expect(await saveQueuedRunEdit(target, "changed", [], [], undefined)).toBeNull();
  expect(savedEditInput.current).not.toHaveProperty("modelSelection");

  beginModelEdit("model-save");
  selectComposerModel(target, pickedModel);
  expect(await saveQueuedRunEdit(target, "changed", [], [], undefined)).toBeNull();
  expect(savedEditInput.current).toMatchObject({ modelSelection: pickedModel });
  expect(selectThreadModel).not.toHaveBeenCalled();
});

it("returns the picked model with the edit's text when the run starts", () => {
  const target = beginModelEdit("model-recovery");
  selectComposerModel(target, pickedModel);
  setComposerDraftText(composerDraftKey(target), "changed");

  appAtomRegistry.set(detail, { projection: { runs: [{ id: runId, status: "running" }] } });
  expect(setComposerModelSelection).toHaveBeenCalledWith(target, pickedModel);
});
