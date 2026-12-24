import {
  QUERY_CACHE_LIMITS,
  QueryCacheIndex,
  recordQueryCacheSave,
} from "@t3tools/client-runtime/state/query-persistence";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

const MAX_MEMORY_QUERY_ENTRIES = 400;
/** Across environments, counting two bytes per character. */
const MAX_MEMORY_QUERY_BYTES = 16 * 1024 * 1024;
/** How far the ages in the index file may lag, so that refreshes do not each rewrite it. */
const INDEX_REFRESH_MS = 60_000;

/** Two independent 32-bit hashes so long JSON query keys map to short, safe filenames. */
export function hashQueryKey(key: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = ((h2 << 5) + h2 + code) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

const folderPath = (environmentId: EnvironmentId) => `${encodeURIComponent(environmentId)}/queries`;
const indexPath = (environmentId: EnvironmentId) => `${folderPath(environmentId)}/index.json`;
const filePath = (environmentId: EnvironmentId, name: string) =>
  `${folderPath(environmentId)}/${name}.json`;

const StoredQueryEntry = Schema.Struct({
  key: Schema.String,
  payload: Schema.String,
  updatedAt: Schema.Number,
});
const decodeStoredQueryEntry = Schema.decodeUnknownOption(Schema.fromJsonString(StoredQueryEntry));
const encodeStoredQueryEntry = Schema.encodeSync(Schema.fromJsonString(StoredQueryEntry));
const decodeIndex = Schema.decodeUnknownOption(Schema.fromJsonString(QueryCacheIndex));
// The rows are plain JSON. Checking up to 256 of them on each new answer would hold the main thread.
const encodeIndex = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const utf8Encoder = new TextEncoder();
const utf8Bytes = (text: string) => utf8Encoder.encode(text).length;

interface QueryEntry {
  /** Absent for an answer too large to keep, whose older copy must go. */
  readonly payload: string | undefined;
  readonly updatedAt: number;
}

export interface QueryStoreBackend {
  readonly readFile: (path: string) => Promise<string | undefined>;
  readonly writeFile: (path: string, contents: string) => Promise<void>;
  /** Deletes a file or a folder. Does nothing when there is none. */
  readonly removeFiles: (path: string) => Promise<void>;
  readonly waitUntilIdle?: Effect.Effect<void>;
}

/**
 * Memory + disk backing for client-runtime's `EnvironmentQueryStore` (PR lists, details, diffs,
 * stats, activity). Memory hits serve tab switches and back-navigation immediately while disk
 * files survive cold restarts.
 *
 * An index file per environment names the files, so the limits hold without listing the folder.
 */
export function createEnvironmentQueryStore(backend: QueryStoreBackend) {
  const memory = new Map<string, QueryEntry>();
  let memoryBytes = 0;
  // Saves not on disk yet. Memory may drop an entry before its write starts.
  const pending = new Map<string, QueryEntry>();
  const generations = new Map<EnvironmentId, number>();
  const indexes = new Map<
    EnvironmentId,
    { readonly rows: QueryCacheIndex; readonly writtenAt: number }
  >();
  const diskLock = Semaphore.makeUnsafe(1);

  const cacheKey = (environmentId: EnvironmentId, key: string) => `${environmentId}\0${key}`;
  const forget = (fullKey: string) => {
    memoryBytes -= (memory.get(fullKey)?.payload?.length ?? 0) * 2;
    memory.delete(fullKey);
  };
  const remember = (fullKey: string, entry: QueryEntry) => {
    forget(fullKey);
    if (entry.payload === undefined) return;
    memory.set(fullKey, entry);
    memoryBytes += entry.payload.length * 2;
    for (const oldest of memory.keys()) {
      if (memory.size <= MAX_MEMORY_QUERY_ENTRIES && memoryBytes <= MAX_MEMORY_QUERY_BYTES) break;
      forget(oldest);
    }
  };
  const recall = (fullKey: string) => {
    const entry = memory.get(fullKey);
    if (entry !== undefined) remember(fullKey, entry);
    return entry ?? pending.get(fullKey);
  };

  const loadIndex = async (environmentId: EnvironmentId) => {
    const stored = decodeIndex(await backend.readFile(indexPath(environmentId)));
    if (Option.isSome(stored)) return { rows: stored.value, writtenAt: 0 };
    // Files no index names, such as those from before the index, would never be deleted.
    await backend.removeFiles(folderPath(environmentId));
    return { rows: [], writtenAt: 0 };
  };

  const writeIndex = (environmentId: EnvironmentId, rows: QueryCacheIndex) =>
    backend.writeFile(indexPath(environmentId), encodeIndex(rows));

  // In this order, an app that stops halfway leaves no file that the index does not name.
  const write = async (environmentId: EnvironmentId, key: string, entry: QueryEntry) => {
    const { payload, updatedAt } = entry;
    const name = hashQueryKey(key);
    const saved = indexes.get(environmentId) ?? (await loadIndex(environmentId));
    const listed = saved.rows.find((row) => row.name === name);
    if (payload === undefined || utf8Bytes(payload) > QUERY_CACHE_LIMITS.payloadBytes) {
      const fullKey = cacheKey(environmentId, key);
      if (memory.get(fullKey) === entry) forget(fullKey);
      if (listed === undefined) return;
      await backend.removeFiles(filePath(environmentId, name));
      const rows = saved.rows.filter((row) => row !== listed);
      await writeIndex(environmentId, rows);
      indexes.set(environmentId, { rows, writtenAt: updatedAt });
      return;
    }
    const contents = encodeStoredQueryEntry({ key, payload, updatedAt });
    const bytes = utf8Bytes(contents);
    const { index: rows, evicted } = recordQueryCacheSave(saved.rows, { name, bytes, updatedAt });
    for (const old of evicted) await backend.removeFiles(filePath(environmentId, old));
    const indexIsDue =
      evicted.length > 0 ||
      listed === undefined ||
      listed.bytes < bytes ||
      updatedAt - saved.writtenAt >= INDEX_REFRESH_MS;
    if (indexIsDue) await writeIndex(environmentId, rows);
    await backend.writeFile(filePath(environmentId, name), contents);
    indexes.set(environmentId, { rows, writtenAt: indexIsDue ? updatedAt : saved.writtenAt });
  };

  /** Resolves once a write in progress is done, so that the files can be deleted. */
  const clearEnvironment = (environmentId: EnvironmentId) =>
    Effect.suspend(() => {
      generations.set(environmentId, (generations.get(environmentId) ?? 0) + 1);
      const prefix = `${environmentId}\0`;
      for (const key of memory.keys()) if (key.startsWith(prefix)) forget(key);
      for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key);
      return diskLock.withPermit(Effect.sync(() => indexes.delete(environmentId)));
    });

  const store = {
    load: Effect.fn("NitroQueryCache.load")(function* (environmentId: EnvironmentId, key: string) {
      const fullKey = cacheKey(environmentId, key);
      const oldestAllowed = (yield* Clock.currentTimeMillis) - QUERY_CACHE_LIMITS.ageMs;
      const cached = recall(fullKey);
      if (cached !== undefined && cached.updatedAt >= oldestAllowed) {
        return Option.fromUndefinedOr(cached.payload);
      }
      const generation = generations.get(environmentId) ?? 0;
      const raw = yield* Effect.tryPromise({
        try: () => backend.readFile(filePath(environmentId, hashQueryKey(key))),
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined));
      // A save during the read is newer than the file.
      const saved = recall(fullKey);
      if (saved !== undefined && saved !== cached) return Option.fromUndefinedOr(saved.payload);
      if (raw === undefined) return Option.none<string>();
      const decoded = decodeStoredQueryEntry(raw);
      if (Option.isNone(decoded)) return Option.none<string>();
      const { payload, updatedAt } = decoded.value;
      if (decoded.value.key !== key || updatedAt < oldestAllowed) return Option.none<string>();
      if ((generations.get(environmentId) ?? 0) === generation) {
        remember(fullKey, { payload, updatedAt });
      }
      return Option.some(payload);
    }),
    save: Effect.fn("NitroQueryCache.save")(function* (
      environmentId: EnvironmentId,
      key: string,
      payload: string,
    ) {
      const fullKey = cacheKey(environmentId, key);
      const entry: QueryEntry = {
        // UTF-8 takes at least one byte per character. The exact count waits for an idle moment.
        payload: payload.length > QUERY_CACHE_LIMITS.payloadBytes ? undefined : payload,
        updatedAt: yield* Clock.currentTimeMillis,
      };
      remember(fullKey, entry);
      pending.set(fullKey, entry);
      const persist = Effect.tryPromise({
        try: async () => {
          if (pending.get(fullKey) === entry) await write(environmentId, key, entry);
        },
        catch: () => undefined,
      }).pipe(Effect.ignore, Effect.uninterruptible);
      yield* (backend.waitUntilIdle ?? Effect.void).pipe(
        Effect.andThen(diskLock.withPermit(persist)),
        Effect.ensuring(
          Effect.sync(() => {
            if (pending.get(fullKey) === entry) pending.delete(fullKey);
          }),
        ),
      );
    }),
  };

  return { store, clearEnvironment };
}
