import {
  type OrchestrationIntelligentSearchMatch,
  type OrchestrationIntelligentSearchThreadsInput,
  type OrchestrationIntelligentSearchThreadsResult,
  type OrchestrationV2IntelligentSearchThreadsInput,
  type OrchestrationV2IntelligentSearchThreadsResult,
  type OrchestrationV2ThreadShellSnapshot,
  ProjectId,
  ThreadId,
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { resolveThreadSearchModelSelection } from "@t3tools/shared/serverSettings";
import { threadSearchPullRequests } from "@t3tools/shared/threadPullRequests";
import type { ThreadSearchCandidate } from "@t3tools/provider-core/server/textGeneration";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { withoutWebhookUrlToken } from "../scheduledTasks/webhookUrlToken.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  nonPlaceholderMessageCondition,
  plainSearchText,
  searchableThreadCondition,
} from "./messageSearchIndex.ts";
import { loadOlderSettledThreadsPage } from "./ShellStream.ts";
import * as ThreadSearch from "./ThreadSearch.ts";

export class IntelligentThreadSearchError extends Schema.TaggedError<IntelligentThreadSearchError>()(
  "IntelligentThreadSearchError",
  {
    operation: Schema.Literals(["query", "decode", "settings", "generate"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Intelligent thread search ${this.operation} failed.`;
  }
}

const TokenList = Schema.fromJsonString(Schema.Array(Schema.String));

const CandidateRow = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  projectTitle: Schema.String,
  branch: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
  pullRequests: Schema.NullOr(Schema.fromJsonString(Schema.Array(ThreadPullRequestLink))),
  linkedPullRequest: Schema.NullOr(Schema.fromJsonString(ThreadLinkedPullRequest)),
  branchPullRequest: Schema.NullOr(Schema.fromJsonString(ThreadLinkedPullRequest)),
  firstUserMessage: Schema.NullOr(Schema.String),
  latestUserMessage: Schema.NullOr(Schema.String),
});

const DEFAULT_MATCH_LIMIT = 10;
const MAX_RECENT_CANDIDATES = 120;
const MAX_LEXICAL_CANDIDATES = 30;
const MAX_TOTAL_CANDIDATES = 150;
const MAX_TITLE_CHARS = 120;
const MAX_FIRST_MESSAGE_CHARS = 180;
const MAX_LATEST_MESSAGE_CHARS = 140;
const MAX_REASON_CHARS = 240;
const SEARCH_RESPONSE_TIMEOUT = "30 seconds" as const;

function sanitizeSnippet(raw: string | null, maxChars: number): string | undefined {
  if (raw === null) return undefined;
  const plain = plainSearchText(raw);
  const redacted = plain.includes("/hooks/") ? withoutWebhookUrlToken(plain) : plain;
  const collapsed = redacted.replace(/\s+/g, " ").trim();
  if (collapsed.length === 0) return undefined;
  return collapsed.length <= maxChars ? collapsed : `${collapsed.slice(0, maxChars - 1)}…`;
}

function sanitizeReason(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (collapsed.length === 0) return "Related thread";
  return collapsed.length <= MAX_REASON_CHARS
    ? collapsed
    : `${collapsed.slice(0, MAX_REASON_CHARS - 1)}…`;
}

function formatCandidatePullRequests(row: typeof CandidateRow.Type): ReadonlyArray<string> {
  return threadSearchPullRequests({
    pullRequests: row.pullRequests ?? undefined,
    linkedPullRequest: row.linkedPullRequest,
    branchPullRequest: row.branchPullRequest,
  }).map((pr) => (pr.title ? `#${pr.number} ${pr.title}` : `#${pr.number}`));
}

const candidateSelectSql = (sql: SqlClient.SqlClient) => sql`
  SELECT
    threads.thread_id AS "threadId",
    threads.project_id AS "projectId",
    threads.title AS title,
    projects.title AS "projectTitle",
    CASE WHEN json_valid(threads.payload_json) THEN json_extract(threads.payload_json, '$.branch') END AS branch,
    threads.updated_at AS "updatedAt",
    CASE WHEN json_valid(threads.payload_json) THEN json_extract(threads.payload_json, '$.pullRequests') END AS "pullRequests",
    CASE WHEN json_valid(threads.payload_json) THEN json_extract(threads.payload_json, '$.linkedPullRequest') END AS "linkedPullRequest",
    CASE WHEN json_valid(threads.payload_json) THEN json_extract(threads.payload_json, '$.branchPullRequest') END AS "branchPullRequest",
    (
      SELECT COALESCE(messages.search_text, json_extract(messages.payload_json, '$.text'))
      FROM orchestration_v2_projection_messages AS messages
      WHERE messages.thread_id = threads.thread_id
        AND messages.role = 'user'
        AND messages.streaming = 0
        AND json_valid(messages.payload_json)
        AND COALESCE(json_extract(messages.payload_json, '$.createdBy'), 'user') = 'user'
        AND json_extract(messages.payload_json, '$.scheduledTaskId') IS NULL
        AND ${nonPlaceholderMessageCondition(sql, "messages")}
      ORDER BY messages.created_at ASC, messages.message_id ASC
      LIMIT 1
    ) AS "firstUserMessage",
    (
      SELECT COALESCE(messages.search_text, json_extract(messages.payload_json, '$.text'))
      FROM orchestration_v2_projection_messages AS messages
      WHERE messages.thread_id = threads.thread_id
        AND messages.role = 'user'
        AND messages.streaming = 0
        AND json_valid(messages.payload_json)
        AND COALESCE(json_extract(messages.payload_json, '$.createdBy'), 'user') = 'user'
        AND json_extract(messages.payload_json, '$.scheduledTaskId') IS NULL
        AND ${nonPlaceholderMessageCondition(sql, "messages")}
      ORDER BY messages.created_at DESC, messages.message_id DESC
      LIMIT 1
    ) AS "latestUserMessage"
  FROM selected_threads
  INNER JOIN orchestration_v2_projection_threads AS threads
    ON threads.thread_id = selected_threads.thread_id
  INNER JOIN projection_projects AS projects
    ON projects.project_id = threads.project_id
`;

export class IntelligentThreadSearch extends Context.Service<
  IntelligentThreadSearch,
  {
    readonly search: (
      input: OrchestrationIntelligentSearchThreadsInput & {
        readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
      },
    ) => Effect.Effect<OrchestrationIntelligentSearchThreadsResult, IntelligentThreadSearchError>;
    readonly olderSettledMatchIds: (input: {
      readonly before: string;
      readonly threadIds: ReadonlyArray<ThreadId>;
      readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
    }) => Effect.Effect<ReadonlyArray<ThreadId>, IntelligentThreadSearchError>;
  }
>()("t3/orchestration-v2/IntelligentThreadSearch") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threadSearch = yield* ThreadSearch.ThreadSearch;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;

  const recentCandidates = SqlSchema.findAll({
    Request: Schema.Struct({
      projectIds: Schema.NullOr(TokenList),
      limit: Schema.Number,
    }),
    Result: CandidateRow,
    execute: ({ projectIds, limit }) => sql`
      WITH selected_threads AS (
        SELECT threads.thread_id
        FROM orchestration_v2_projection_threads AS threads
        INNER JOIN projection_projects AS projects
          ON projects.project_id = threads.project_id
        WHERE ${searchableThreadCondition(sql, "threads")}
          AND projects.deleted_at IS NULL
          AND (${projectIds} IS NULL
            OR threads.project_id IN (SELECT value FROM json_each(${projectIds})))
        ORDER BY threads.updated_at DESC, threads.thread_id DESC
        LIMIT ${limit}
      )
      ${candidateSelectSql(sql)}
      ORDER BY threads.updated_at DESC, threads.thread_id DESC
    `,
  });

  const candidatesById = SqlSchema.findAll({
    Request: Schema.Struct({
      threadIds: TokenList,
      projectIds: Schema.NullOr(TokenList),
    }),
    Result: CandidateRow,
    execute: ({ threadIds, projectIds }) => sql`
      WITH selected_threads AS (
        SELECT threads.thread_id
        FROM orchestration_v2_projection_threads AS threads
        INNER JOIN projection_projects AS projects
          ON projects.project_id = threads.project_id
        WHERE threads.thread_id IN (SELECT value FROM json_each(${threadIds}))
          AND ${searchableThreadCondition(sql, "threads")}
          AND projects.deleted_at IS NULL
          AND (${projectIds} IS NULL
            OR threads.project_id IN (SELECT value FROM json_each(${projectIds})))
      )
      ${candidateSelectSql(sql)}
    `,
  });

  const olderSettledIds = SqlSchema.findAll({
    Request: Schema.Struct({
      before: Schema.String,
      threadIds: TokenList,
      projectIds: Schema.NullOr(TokenList),
    }),
    Result: Schema.Struct({ id: ThreadId }),
    execute: ({ before, threadIds, projectIds }) => sql`
      SELECT threads.thread_id AS id
      FROM orchestration_v2_projection_threads AS threads
      WHERE threads.thread_id IN (SELECT value FROM json_each(${threadIds}))
        AND (CASE WHEN json_valid(threads.payload_json) THEN json_extract(threads.payload_json, '$.settledOverride') END) = 'settled'
        AND (CASE WHEN json_valid(threads.payload_json) THEN json_extract(threads.payload_json, '$.settledAt') END) < ${before}
        AND ${searchableThreadCondition(sql, "threads")}
        AND (${projectIds} IS NULL
          OR threads.project_id IN (SELECT value FROM json_each(${projectIds})))
    `,
  });

  const read = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(
        (cause) =>
          new IntelligentThreadSearchError({
            operation: Schema.isSchemaError(cause) ? "decode" : "query",
            cause,
          }),
      ),
    );

  const search: IntelligentThreadSearch["Service"]["search"] = Effect.fn(
    "IntelligentThreadSearch.search",
  )(function* (input) {
    const limit = input.limit ?? DEFAULT_MATCH_LIMIT;
    const projectIds = input.projectIds ?? null;
    const recent = yield* read(recentCandidates({ projectIds, limit: MAX_RECENT_CANDIDATES }));
    const seen = new Set(recent.map((row) => row.threadId));

    // Hybrid boost: pull older threads whose messages lexically overlap the query so semantic
    // ranking can still see relevant threads outside the recent window.
    const lexicalIds = yield* threadSearch
      .search({
        query: input.query,
        limit: MAX_LEXICAL_CANDIDATES,
        ...(projectIds === null ? {} : { projectIds }),
      })
      .pipe(
        Effect.map((result) =>
          result.matches
            .map((match) => match.threadId)
            .filter((threadId) => !seen.has(threadId))
            .slice(0, MAX_TOTAL_CANDIDATES - recent.length),
        ),
        Effect.orElseSucceed(() => [] as ReadonlyArray<ThreadId>),
      );

    const extra =
      lexicalIds.length === 0
        ? []
        : yield* read(candidatesById({ threadIds: lexicalIds, projectIds }));
    const rows = [...recent, ...extra].slice(0, MAX_TOTAL_CANDIDATES);
    if (rows.length === 0) return { matches: [] };

    const candidates: ReadonlyArray<ThreadSearchCandidate> = rows.map((row, offset) => {
      const first = sanitizeSnippet(row.firstUserMessage, MAX_FIRST_MESSAGE_CHARS);
      const latestRaw = sanitizeSnippet(row.latestUserMessage, MAX_LATEST_MESSAGE_CHARS);
      const latest = latestRaw && latestRaw !== first ? latestRaw : undefined;
      const pullRequests = formatCandidatePullRequests(row);
      return {
        index: offset + 1,
        title: sanitizeSnippet(row.title, MAX_TITLE_CHARS) ?? row.title.slice(0, MAX_TITLE_CHARS),
        projectTitle: row.projectTitle,
        branch: row.branch,
        updatedAt: row.updatedAt,
        ...(pullRequests.length > 0 ? { pullRequests } : {}),
        ...(first !== undefined ? { firstUserMessage: first } : {}),
        ...(latest !== undefined ? { latestUserMessage: latest } : {}),
      };
    });

    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) => new IntelligentThreadSearchError({ operation: "settings", cause }),
      ),
    );
    const providers = yield* providerRegistry.getProviders;
    const modelSelection = resolveThreadSearchModelSelection(settings, providers);

    const generated = yield* Effect.scoped(
      Effect.gen(function* () {
        // Providers run in a working directory; thread search must never read a checkout.
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-search-" });
        return yield* textGeneration.searchThreads({
          cwd,
          query: input.query,
          candidates,
          limit,
          modelSelection,
          responseTimeout: SEARCH_RESPONSE_TIMEOUT,
        });
      }),
    ).pipe(
      Effect.mapError(
        (cause) => new IntelligentThreadSearchError({ operation: "generate", cause }),
      ),
    );

    const matchedIndices = new Set<number>();
    const matches: OrchestrationIntelligentSearchMatch[] = [];
    for (const candidateMatch of generated.matches) {
      if (matches.length >= limit) break;
      const idx = candidateMatch.index;
      if (idx < 1 || idx > rows.length || matchedIndices.has(idx)) continue;
      matchedIndices.add(idx);
      const row = rows[idx - 1]!;
      matches.push({
        threadId: row.threadId,
        projectId: row.projectId,
        reason: sanitizeReason(candidateMatch.reason),
      });
    }

    return { matches };
  });

  const olderSettledMatchIds: IntelligentThreadSearch["Service"]["olderSettledMatchIds"] =
    Effect.fn("IntelligentThreadSearch.olderSettledMatchIds")(function* ({
      before,
      threadIds,
      projectIds,
    }) {
      if (threadIds.length === 0) return [];
      const unique = [...new Set(threadIds)];
      const older = new Set(
        (yield* read(
          olderSettledIds({
            before,
            threadIds: unique,
            projectIds: projectIds ?? null,
          }),
        )).map((row) => row.id),
      );
      return unique.filter((id) => older.has(id));
    });

  return IntelligentThreadSearch.of({ search, olderSettledMatchIds });
});

export const layer = Layer.effect(IntelligentThreadSearch, make);

export const searchThreadsIntelligentWithOlderSettledRows = Effect.fn(
  "IntelligentThreadSearch.searchThreadsIntelligentWithOlderSettledRows",
)(function* <E1, E2, E3, E4, E5>(input: {
  readonly request: OrchestrationV2IntelligentSearchThreadsInput;
  readonly search: (
    input: Parameters<IntelligentThreadSearch["Service"]["search"]>[0],
  ) => Effect.Effect<OrchestrationIntelligentSearchThreadsResult, E1>;
  readonly olderSettledMatchIds: (
    input: Parameters<IntelligentThreadSearch["Service"]["olderSettledMatchIds"]>[0],
  ) => Effect.Effect<ReadonlyArray<ThreadId>, E2>;
  readonly sql: SqlClient.SqlClient;
  readonly readThreads: (
    threadIds: ReadonlyArray<ThreadId>,
  ) => Effect.Effect<Effect.Effect<OrchestrationV2ThreadShellSnapshot, E4>, E3>;
  readonly latestSequence: Effect.Effect<number, E5>;
}) {
  const { olderSettledBefore, ...request } = input.request;
  const result: OrchestrationV2IntelligentSearchThreadsResult = yield* input.search(request);
  if (olderSettledBefore === undefined || result.matches.length === 0) return result;
  const threadIds = yield* input.olderSettledMatchIds({
    before: olderSettledBefore,
    threadIds: result.matches.map((match) => match.threadId),
    projectIds: request.projectIds,
  });
  if (threadIds.length === 0) return result;
  const older = yield* loadOlderSettledThreadsPage({
    sql: input.sql,
    listThreads: Effect.succeed({ threadIds, counts: [] }),
    readThreads: input.readThreads,
    latestSequence: input.latestSequence,
  });
  return { ...result, snapshotSequence: older.snapshotSequence, threads: older.threads };
});
