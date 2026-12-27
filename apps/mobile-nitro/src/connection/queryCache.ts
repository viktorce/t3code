import {
  fitsQueryCache,
  QUERY_CACHE_LIMITS,
} from "@t3tools/client-runtime/state/query-persistence";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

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
const queryCachePath = (environmentId: EnvironmentId, key: string) =>
  `${folderPath(environmentId)}/${hashQueryKey(key)}.json`;

const StoredQueryEntry = Schema.Struct({
  key: Schema.String,
  payload: Schema.String,
});
const decodeStoredQueryEntry = Schema.decodeUnknownOption(Schema.fromJsonString(StoredQueryEntry));
const encodeStoredQueryEntry = Schema.encodeSync(Schema.fromJsonString(StoredQueryEntry));

/** How long a prune waits for the other writes of a burst, such as a list's many small answers. */
const PRUNE_DELAY_MS = 2_000;

export interface QueryStoreBackend {
  /** The file's text, or `undefined` when it is absent or was last written over `maxAgeMs` ago. */
  readonly readFile: (path: string, maxAgeMs: number) => Promise<string | undefined>;
  readonly writeFile: (path: string, contents: string) => Promise<void>;
  readonly removeFiles: (path: string) => Promise<void>;
  /** Deletes the folder's files past the limits, the oldest by modification date first. */
  readonly pruneFiles: (
    folder: string,
    maxFiles: number,
    maxBytes: number,
    maxAgeMs: number,
  ) => Promise<void>;
  readonly waitUntilIdle?: Effect.Effect<void>;
}

/**
 * Files behind client-runtime's `EnvironmentQueryStore` (PR lists, details, diffs, stats,
 * activity), so a screen paints before its query answers. The query atoms keep recent answers in
 * memory and only read here without one, so this keeps none. A file's modification date is the
 * answer's age, which leaves no index to keep in step with files the OS may purge.
 */
export function createEnvironmentQueryStore(files: QueryStoreBackend) {
  const clears = new Map<EnvironmentId, number>();
  const loaded = new Set<EnvironmentId>();
  const pruneTimers = new Map<EnvironmentId, ReturnType<typeof setTimeout>>();
  // An interrupted save's file write keeps running, so writes queue here rather than on the fiber.
  let queue = Promise.resolve();
  const enqueue = (write: () => Promise<void>) =>
    (queue = queue.then(write).catch(() => undefined));

  const pruneSoon = (environmentId: EnvironmentId) => {
    if (pruneTimers.has(environmentId)) return;
    const timer = setTimeout(() => {
      pruneTimers.delete(environmentId);
      void enqueue(() =>
        files.pruneFiles(
          folderPath(environmentId),
          QUERY_CACHE_LIMITS.answers,
          QUERY_CACHE_LIMITS.totalBytes,
          QUERY_CACHE_LIMITS.ageMs,
        ),
      );
    }, PRUNE_DELAY_MS);
    pruneTimers.set(environmentId, timer);
  };

  const store = {
    load: Effect.fn("NitroQueryCache.load")(function* (environmentId: EnvironmentId, key: string) {
      if (!loaded.has(environmentId)) {
        loaded.add(environmentId);
        // For what an earlier run or a build without limits left, which may never see a save.
        pruneSoon(environmentId);
      }
      const raw = yield* Effect.promise(async () => {
        try {
          return await files.readFile(queryCachePath(environmentId, key), QUERY_CACHE_LIMITS.ageMs);
        } catch {
          return undefined;
        }
      });
      if (raw === undefined) return Option.none<string>();
      const decoded = decodeStoredQueryEntry(raw);
      return Option.isSome(decoded) && decoded.value.key === key
        ? Option.some(decoded.value.payload)
        : Option.none<string>();
    }),
    save: Effect.fn("NitroQueryCache.save")(function* (
      environmentId: EnvironmentId,
      key: string,
      payload: string,
    ) {
      const clear = clears.get(environmentId);
      if (files.waitUntilIdle !== undefined) yield* files.waitUntilIdle;
      yield* Effect.promise(() =>
        enqueue(async () => {
          if (clears.get(environmentId) !== clear) return;
          const path = queryCachePath(environmentId, key);
          // An answer too large to keep must not leave its older copy to paint on the next start.
          if (!fitsQueryCache(payload)) return files.removeFiles(path);
          // Before the write, so that a clear while it runs cancels this too.
          pruneSoon(environmentId);
          await files.writeFile(path, encodeStoredQueryEntry({ key, payload }));
        }),
      );
    }),
  };

  /** Resolves once every write before it is done, so that the files can be deleted. */
  const clearEnvironment = (environmentId: EnvironmentId): Promise<void> => {
    clears.set(environmentId, (clears.get(environmentId) ?? 0) + 1);
    clearTimeout(pruneTimers.get(environmentId));
    pruneTimers.delete(environmentId);
    return enqueue(() => Promise.resolve());
  };

  return { store, clearEnvironment };
}
