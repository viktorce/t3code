import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class EnvironmentQueryStore extends Context.Reference<{
  readonly load: (
    environmentId: EnvironmentId,
    key: string,
  ) => Effect.Effect<Option.Option<string>>;
  readonly save: (
    environmentId: EnvironmentId,
    key: string,
    payload: string,
  ) => Effect.Effect<void>;
} | null>("@t3tools/client-runtime/EnvironmentQueryStore", {
  defaultValue: () => null,
}) {}

/** What the saved query answers of one environment may take on a device. */
export const QUERY_CACHE_LIMITS = {
  rows: 256,
  bytes: 32 * 1024 * 1024,
  payloadBytes: 4 * 1024 * 1024,
  ageMs: 30 * 24 * 60 * 60_000,
} as const;

/** The saved answers of one environment for a store that cannot list them, oldest save first. */
export const QueryCacheIndex = Schema.Array(
  Schema.Struct({ name: Schema.String, bytes: Schema.Number, updatedAt: Schema.Number }),
);
export type QueryCacheIndex = typeof QueryCacheIndex.Type;

/** Adds a save to the index and names the older saves that no longer fit. */
export function recordQueryCacheSave(index: QueryCacheIndex, saved: QueryCacheIndex[number]) {
  const kept = [saved];
  const evicted: Array<string> = [];
  let bytes = saved.bytes;
  for (const row of [...index].reverse()) {
    if (row.name === saved.name) continue;
    bytes += row.bytes;
    if (
      kept.length < QUERY_CACHE_LIMITS.rows &&
      bytes <= QUERY_CACHE_LIMITS.bytes &&
      row.updatedAt >= saved.updatedAt - QUERY_CACHE_LIMITS.ageMs
    ) {
      kept.push(row);
    } else {
      evicted.push(row.name);
    }
  }
  return { index: kept.reverse(), evicted };
}

export interface QueryPersistence<A> {
  readonly load: (environmentId: EnvironmentId, key: string) => Effect.Effect<Option.Option<A>>;
  readonly save: (environmentId: EnvironmentId, key: string, value: A) => Effect.Effect<void>;
}

export function persistQuery<A, I>(schema: Schema.Codec<A, I>): QueryPersistence<A> {
  const codec = Schema.fromJsonString(Schema.toCodecJson(schema));
  return {
    load: Effect.fn("queryPersistence.load")(function* (environmentId, key) {
      const store = yield* EnvironmentQueryStore;
      if (store === null) return Option.none<A>();
      const stored = yield* store.load(environmentId, key);
      if (Option.isNone(stored)) return Option.none<A>();
      return yield* Schema.decodeEffect(codec)(stored.value).pipe(
        Effect.asSome,
        Effect.catch(() => Effect.succeedNone),
      );
    }),
    save: Effect.fn("queryPersistence.save")(
      function* (environmentId, key, value) {
        const store = yield* EnvironmentQueryStore;
        if (store === null) return;
        const payload = yield* Schema.encodeEffect(codec)(value);
        yield* store.save(environmentId, key, payload);
      },
      Effect.catch(() => Effect.logWarning("Offline query cache save failed")),
    ),
  };
}
