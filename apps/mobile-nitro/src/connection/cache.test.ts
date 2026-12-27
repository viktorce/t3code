import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";

import { createImageStore } from "./imageStore.ts";
import { createEnvironmentQueryStore, hashQueryKey } from "./queryCache.ts";

describe("createEnvironmentQueryStore", () => {
  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const files = new Map<string, string>();
    const ages = new Map<string, number>();
    const backend = {
      readFile: async (path: string, maxAgeMs: number) =>
        (ages.get(path) ?? 0) > maxAgeMs ? undefined : files.get(path),
      writeFile: async (path: string, contents: string) => {
        files.set(path, contents);
      },
      removeFiles: async (path: string) => {
        files.delete(path);
      },
      pruneFiles: async () => {},
    };
    return { files, ages, backend };
  }

  it.effect(
    "reads answers after a restart, but none that is expired, corrupt, mismatched or too large",
    () =>
      Effect.gen(function* () {
        const { files, ages, backend } = setup();
        const list = '["pull-requests","list"]';
        const first = createEnvironmentQueryStore(backend);
        yield* first.store.save(envA, list, '{"entries":[1]}');
        yield* first.store.save(envA, "grew", "{}");
        yield* first.store.save(envA, "grew", "é".repeat(2 * 1024 * 1024 + 1));

        const { store } = createEnvironmentQueryStore(backend);
        expect(yield* store.load(envA, list)).toEqual(Option.some('{"entries":[1]}'));
        expect(yield* store.load(envA, "grew")).toEqual(Option.none());

        const path = `${encodeURIComponent(envA)}/queries/${hashQueryKey("key")}.json`;
        files.set(path, "{bad json");
        expect(yield* store.load(envA, "key")).toEqual(Option.none());
        // Protects against hash collisions.
        files.set(path, JSON.stringify({ key: "different-key", payload: "wrong" }));
        expect(yield* store.load(envA, "key")).toEqual(Option.none());

        ages.set(`env-a/queries/${hashQueryKey(list)}.json`, 31 * 24 * 60 * 60_000);
        expect(yield* store.load(envA, list)).toEqual(Option.none());
      }),
  );

  it.effect(
    "prunes once after a burst of saves, without holding up a load, and not after a clear",
    () =>
      Effect.gen(function* () {
        const { backend } = setup();
        const pruning = Promise.withResolvers<void>();
        const pruned = Promise.withResolvers<void>();
        const prunes: Array<string> = [];
        const { store, clearEnvironment } = createEnvironmentQueryStore({
          ...backend,
          pruneFiles: (folder) => {
            prunes.push(folder);
            pruning.resolve();
            return pruned.promise;
          },
        });
        for (let index = 0; index < 50; index++) yield* store.save(envA, `answer-${index}`, "{}");
        expect(prunes).toEqual([]);
        vi.runAllTimers();
        yield* Effect.promise(() => pruning.promise);
        expect(yield* store.load(envA, "answer-0")).toEqual(Option.some("{}"));

        pruned.resolve();
        yield* store.save(envA, "later", "{}");
        yield* Effect.promise(() => clearEnvironment(envA));
        expect(vi.getTimerCount()).toBe(0);
        expect(prunes).toEqual(["env-a/queries"]);
      }),
  );

  it.effect("clears after a running write, and drops saves from before the clear", () =>
    Effect.gen(function* () {
      const { files, backend } = setup();
      const writing = Promise.withResolvers<void>();
      const written = Promise.withResolvers<void>();
      const idle = Promise.withResolvers<void>();
      let scrolling = false;
      const { store, clearEnvironment } = createEnvironmentQueryStore({
        ...backend,
        writeFile: async (path, contents) => {
          writing.resolve();
          await written.promise;
          await backend.writeFile(path, contents);
        },
        waitUntilIdle: Effect.suspend(() =>
          scrolling ? Effect.promise(() => idle.promise) : Effect.void,
        ),
      });
      const save = (environmentId: EnvironmentId, key: string) =>
        store.save(environmentId, key, "{}").pipe(Effect.forkChild({ startImmediately: true }));
      const running = yield* save(envA, "running");
      yield* Effect.promise(() => writing.promise);
      scrolling = true;
      const waiting = [yield* save(envA, "waiting"), yield* save(envB, "waiting")];

      const cleared = clearEnvironment(envA).then(() => files.clear());
      written.resolve();
      yield* Effect.promise(() => cleared);
      idle.resolve();
      yield* Fiber.joinAll([running, ...waiting]);
      expect([...files.keys()]).toEqual([`env-b/queries/${hashQueryKey("waiting")}.json`]);
    }),
  );
});

describe("createImageStore", () => {
  const environmentId = EnvironmentId.make("env-a");

  function setup(megabytes: number) {
    const image = new Uint8Array(megabytes * 1024 * 1024);
    image.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const files = new Map<string, ArrayBuffer>();
    let downloads = 0;
    const open = () => {
      const store = createImageStore({
        readFile: async (path) => {
          const bytes = files.get(path);
          if (bytes === undefined) throw new Error("No such file");
          return bytes;
        },
        writeFile: async (path, bytes) => {
          files.set(path, bytes);
        },
        removeFiles: async (path) => {
          for (const file of files.keys()) if (file.startsWith(`${path}/`)) files.delete(file);
        },
        filesSize: async (path) =>
          [...files].reduce(
            (size, [file, bytes]) => (file.startsWith(`${path}/`) ? size + bytes.byteLength : size),
            0,
          ),
        fileName: (key) => `${key}.image`,
      });
      const clear = () => store.clearEnvironment(environmentId);
      const load = async (key: string, meanwhile = () => {}, mayStay = () => true) => {
        await store.load(
          environmentId,
          key,
          async () => {
            downloads += 1;
            meanwhile();
            return image.buffer;
          },
          mayStay,
        );
        // Resolves once every write before it is done.
        await store.clearEnvironment(EnvironmentId.make("env-b"));
      };
      return { load, clear };
    };
    const stored = () => [...files.keys()].flatMap((file) => /(\w+)\.image$/.exec(file)?.[1] ?? []);
    return { open, stored, downloads: () => downloads };
  }

  it("stores no download of an environment that was cleared or removed meanwhile", async () => {
    const { open, stored, downloads } = setup(1);
    const { load, clear } = open();
    await load("kept");
    await load("kept");
    expect(downloads()).toBe(1);

    const lookup = load("clearedInLookup");
    await clear();
    await lookup;
    await load("clearedInDownload", clear);
    let registered = true;
    await load(
      "removed",
      () => {
        registered = false;
      },
      () => registered,
    );
    expect(stored()).toEqual(["kept"]);
  });

  it("keeps the newest images within its limit, also after an app start", async () => {
    const { open, stored } = setup(10);
    const { load } = open();
    for (const key of "abcdefghijkl") await load(key);
    // Both folders are full now, and only the older one may be emptied.
    await open().load("m");
    expect(stored().sort().join("")).toBe("ghijklm");
  });
});
