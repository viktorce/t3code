import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { createImageStore } from "./imageStore.ts";
import { createEnvironmentQueryStore, hashQueryKey } from "./queryCache.ts";

describe("createEnvironmentQueryStore", () => {
  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");

  it.effect("serves memory hits immediately and survives cold reloads from disk", () =>
    Effect.gen(function* () {
      const files = new Map<string, string>();
      let reads = 0;
      const backend = {
        readFile: async (path: string) => {
          if (!path.endsWith("/index.json")) reads += 1;
          return files.get(path);
        },
        writeFile: async (path: string, contents: string) => {
          files.set(path, contents);
        },
        removeFiles: async () => {},
      };

      const first = createEnvironmentQueryStore(backend);
      yield* first.store.save(envA, '["pull-requests","list"]', '{"entries":[1]}');
      const memoryHit = yield* first.store.load(envA, '["pull-requests","list"]');
      expect(memoryHit).toEqual(Option.some('{"entries":[1]}'));
      expect(reads).toBe(0);

      // Simulate a cold restart with a fresh in-memory cache over the same disk files.
      const reopened = createEnvironmentQueryStore(backend);
      const diskHit = yield* reopened.store.load(envA, '["pull-requests","list"]');
      expect(diskHit).toEqual(Option.some('{"entries":[1]}'));
      expect(reads).toBe(1);
    }),
  );

  it.effect("keeps the newest answers within its limits, also after an app start", () =>
    Effect.gen(function* () {
      const megabyte = 1024 * 1024;
      // Written by an app version without an index.
      const files = new Map([["env-a/queries/old.json", "old"]]);
      const open = () =>
        createEnvironmentQueryStore({
          readFile: async (path) => files.get(path),
          writeFile: async (path, contents) => {
            files.set(path, contents);
          },
          removeFiles: async (path) => {
            for (const file of files.keys())
              if (file === path || file.startsWith(`${path}/`)) files.delete(file);
          },
        }).store;
      const stored = () =>
        Effect.filter(
          Array.from({ length: 40 }, (_, index) => `diff-${index}`),
          (key) => Effect.map(open().load(envA, key), Option.isSome),
        );

      const first = open();
      for (let index = 0; index < 20; index++) {
        yield* first.save(envA, `diff-${index}`, "x".repeat(megabyte));
      }
      const second = open();
      for (let index = 20; index < 40; index++) {
        yield* second.save(envA, `diff-${index}`, "x".repeat(megabyte));
      }
      // Each file is slightly over 1 MiB, so 31 fit in 32 MiB.
      expect(yield* stored()).toEqual(
        Array.from({ length: 31 }, (_, index) => `diff-${index + 9}`),
      );
      expect(files.size).toBe(31 + 1);

      // An answer over the payload limit also drops its older copy.
      yield* second.save(envA, "diff-39", "x".repeat(4 * megabyte + 1));
      expect(yield* second.load(envA, "diff-39")).toEqual(Option.none());
      // Its room is free again: another answer evicts nothing.
      yield* second.save(envA, "diff-0", "x".repeat(megabyte));
      expect(yield* stored()).toEqual([
        "diff-0",
        ...Array.from({ length: 30 }, (_, index) => `diff-${index + 9}`),
      ]);
    }),
  );

  it.effect("clears only the target environment and ignores corrupt or mismatched files", () =>
    Effect.gen(function* () {
      const files = new Map<string, string>();
      const queryStore = createEnvironmentQueryStore({
        readFile: async (path) => files.get(path),
        writeFile: async (path, contents) => {
          files.set(path, contents);
        },
        removeFiles: async () => {},
      });

      yield* queryStore.store.save(envA, "key-1", "payload-a");
      yield* queryStore.store.save(envB, "key-1", "payload-b");

      yield* queryStore.clearEnvironment(envA);
      files.clear();

      expect(yield* queryStore.store.load(envA, "key-1")).toEqual(Option.none());
      expect(yield* queryStore.store.load(envB, "key-1")).toEqual(Option.some("payload-b"));

      // Corrupt disk payload returns None safely.
      const key = "corrupt-key";
      files.set(`${encodeURIComponent(envA)}/queries/${hashQueryKey(key)}.json`, "{bad json");
      expect(yield* queryStore.store.load(envA, key)).toEqual(Option.none());

      // Mismatched envelope key returns None safely (protects against hash collisions).
      files.set(
        `${encodeURIComponent(envA)}/queries/${hashQueryKey(key)}.json`,
        JSON.stringify({ key: "different-key", payload: "wrong", updatedAt: 0 }),
      );
      expect(yield* queryStore.store.load(envA, key)).toEqual(Option.none());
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
