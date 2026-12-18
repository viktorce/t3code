import { assert, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TextGenerationError,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
  type ServerSettings,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import type { ThreadSearchGenerationInput } from "@t3tools/provider-core/server/textGeneration";
import { createModelSelection } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as IntelligentThreadSearch from "./IntelligentThreadSearch.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadSearch from "./ThreadSearch.ts";

const providerInstanceId = ProviderInstanceId.make("codex");
const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 8, 27, 0, minute));

const createProject = (projectId: ProjectId, title: string = projectId) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make(`created:${projectId}`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: DateTime.formatIso(at(0)),
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title,
        workspaceRoot: `/work/${projectId}`,
        defaultModelSelection: null,
        scripts: [],
        createdAt: DateTime.formatIso(at(0)),
        updatedAt: DateTime.formatIso(at(0)),
      },
    }),
  );

const threadEvent = (
  threadId: ThreadId,
  projectId: ProjectId,
  overrides: {
    readonly title?: string;
    readonly branch?: string | null;
    readonly archivedAt?: DateTime.Utc;
    readonly settledAt?: DateTime.Utc;
    readonly occurredAt?: DateTime.Utc;
  } = {},
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`created:${threadId}`),
  type: "thread.created",
  threadId,
  providerInstanceId,
  occurredAt: overrides.occurredAt ?? at(0),
  payload: {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId,
    title: overrides.title ?? threadId,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: overrides.branch ?? null,
    worktreePath: null,
    linkedPullRequest: null,
    branchPullRequest: null,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    },
    forkedFrom: null,
    createdAt: overrides.occurredAt ?? at(0),
    updatedAt: overrides.occurredAt ?? at(0),
    archivedAt: overrides.archivedAt ?? null,
    settledOverride: overrides.settledAt === undefined ? null : "settled",
    settledAt: overrides.settledAt ?? null,
    lastVisitedAt: null,
    deletedAt: null,
  },
});

const userMessageEvent = (
  threadId: ThreadId,
  messageId: string,
  text: string,
  minute: number,
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`msg:${threadId}:${messageId}`),
  type: "message.updated",
  threadId,
  providerInstanceId,
  occurredAt: at(minute),
  payload: {
    createdBy: "user",
    creationSource: "web",
    id: MessageId.make(messageId),
    threadId,
    runId: null,
    nodeId: null,
    role: "user",
    text,
    attachments: [],
    streaming: false,
    createdAt: at(minute),
    updatedAt: at(minute),
  },
});

function makeTestLayer(options: {
  readonly settings?: Partial<ServerSettings>;
  readonly onSearch: (input: ThreadSearchGenerationInput) => Effect.Effect<{
    readonly matches: ReadonlyArray<{ readonly index: number; readonly reason: string }>;
  }>;
}) {
  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    ...options.settings,
  };
  const baseTextGen = TextGenerationOperations.fromRunner("test-intelligent-search", (request) =>
    Effect.fail(
      new TextGenerationError({
        operation: request.operation,
        detail: "Unexpected operation in test",
      }),
    ),
  );
  const textGenLayer = Layer.succeed(TextGeneration.TextGeneration, {
    ...baseTextGen,
    searchThreads: (input) => options.onSearch(input),
  });
  const settingsLayer = Layer.succeed(ServerSettingsModule.ServerSettingsService, {
    start: Effect.void,
    ready: Effect.void,
    getSettings: Effect.succeed(settings),
    updateSettings: () => Effect.succeed(settings),
    streamChanges: Stream.empty,
  } as never);
  const providersLayer = Layer.succeed(ProviderRegistry.ProviderRegistry, {
    getProviders: Effect.succeed([
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driverKind: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        installed: true,
        supportsTextGeneration: true,
      },
      {
        instanceId: ProviderInstanceId.make("codex"),
        driverKind: ProviderDriverKind.make("codex"),
        enabled: true,
        installed: true,
        supportsTextGeneration: true,
      },
    ]),
    refresh: () => Effect.succeed([]),
    refreshModelCatalogs: () => Effect.succeed([]),
    streamChanges: Stream.empty,
  } as never);
  return Layer.mergeAll(
    IntelligentThreadSearch.layer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
    ProjectStore.layer,
  ).pipe(
    Layer.provideMerge(ThreadSearch.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(textGenLayer),
    Layer.provideMerge(settingsLayer),
    Layer.provideMerge(providersLayer),
    Layer.provideMerge(NodeServices.layer),
  );
}

it.effect(
  "uses threadSearchModelSelection, sanitizes candidate snippets, and filters invalid matches",
  () => {
    const searchModel: ModelSelection = createModelSelection(
      ProviderInstanceId.make("claudeAgent"),
      "claude-haiku-4-5",
    );
    const seenInputs: ThreadSearchGenerationInput[] = [];
    const layer = makeTestLayer({
      settings: {
        threadSearchModelSelection: searchModel,
        providerInstances: {
          [ProviderInstanceId.make("claudeAgent")]: {
            driver: ProviderDriverKind.make("claudeAgent"),
            enabled: true,
            config: {},
          },
        },
      },
      onSearch: (input) =>
        Effect.sync(() => {
          seenInputs.push(input);
          const scrollIdx = input.candidates.find((c) => c.title === "Fix scroll bounce")?.index;
          return {
            matches: [
              // Out-of-bounds and duplicate indices must be dropped cleanly.
              { index: 999, reason: "Invalid" },
              ...(scrollIdx !== undefined
                ? [
                    { index: scrollIdx, reason: "  Fixes Safari scroll bounce  " },
                    { index: scrollIdx, reason: "Duplicate should be ignored" },
                  ]
                : []),
            ],
          };
        }),
    });

    return Effect.gen(function* () {
      const projection = yield* ProjectionStore.ProjectionStoreV2;
      const intelligent = yield* IntelligentThreadSearch.IntelligentThreadSearch;
      const projectId = ProjectId.make("proj-app");
      yield* createProject(projectId, "T3 App");

      const t1 = ThreadId.make("thread-scroll");
      const t2 = ThreadId.make("thread-archived");
      yield* projection.apply(threadEvent(t1, projectId, { title: "Fix scroll bounce" }));
      yield* projection.apply(
        userMessageEvent(
          t1,
          "m1",
          "Fix Safari bounce and ignore https://example.com/api/hooks/task-1/secret-token-value",
          1,
        ),
      );
      yield* projection.apply(
        threadEvent(t2, projectId, {
          title: "Archived scroll task",
          archivedAt: at(2),
        }),
      );

      const result = yield* intelligent.search({
        query: "safari jumping in thread list",
        limit: 5,
      });

      assert.equal(seenInputs.length, 1);
      assert.deepStrictEqual(seenInputs[0]!.modelSelection, searchModel);
      assert.equal(seenInputs[0]!.candidates.length, 1);
      assert.equal(seenInputs[0]!.candidates[0]!.title, "Fix scroll bounce");
      assert.isFalse(
        seenInputs[0]!.candidates[0]!.firstUserMessage?.includes("secret-token-value") ?? false,
      );
      assert.deepStrictEqual(result.matches, [
        {
          threadId: t1,
          projectId,
          reason: "Fixes Safari scroll bounce",
        },
      ]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("falls back to textGenerationModelSelection and reports older settled matches", () => {
  const textGenModel: ModelSelection = createModelSelection(
    ProviderInstanceId.make("codex"),
    "gpt-5-mini",
  );
  const seenModels: ModelSelection[] = [];
  const layer = makeTestLayer({
    settings: {
      textGenerationModelSelection: textGenModel,
      threadSearchModelSelection: null,
    },
    onSearch: (input) =>
      Effect.sync(() => {
        seenModels.push(input.modelSelection);
        return {
          matches: input.candidates.map((candidate) => ({
            index: candidate.index,
            reason: `Matched ${candidate.title}`,
          })),
        };
      }),
  });

  return Effect.gen(function* () {
    const projection = yield* ProjectionStore.ProjectionStoreV2;
    const intelligent = yield* IntelligentThreadSearch.IntelligentThreadSearch;
    const projectA = ProjectId.make("proj-a");
    const projectB = ProjectId.make("proj-b");
    yield* createProject(projectA, "Alpha");
    yield* createProject(projectB, "Beta");

    const oldThread = ThreadId.make("thread-old");
    const otherThread = ThreadId.make("thread-other");
    yield* projection.apply(
      threadEvent(oldThread, projectA, {
        title: "OAuth token renewal",
        settledAt: at(1),
      }),
    );
    yield* projection.apply(
      threadEvent(otherThread, projectB, {
        title: "Unrelated project task",
      }),
    );

    const result = yield* intelligent.search({
      query: "auth refresh",
      projectIds: [projectA],
    });

    assert.deepStrictEqual(seenModels, [textGenModel]);
    assert.deepStrictEqual(result.matches, [
      {
        threadId: oldThread,
        projectId: projectA,
        reason: "Matched OAuth token renewal",
      },
    ]);

    const olderIds = yield* intelligent.olderSettledMatchIds({
      before: DateTime.formatIso(at(5)),
      threadIds: [oldThread],
      projectIds: [projectA],
    });
    assert.deepStrictEqual(olderIds, [oldThread]);
  }).pipe(Effect.provide(layer));
});
