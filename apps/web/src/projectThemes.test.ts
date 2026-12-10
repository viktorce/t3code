import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveGlobalThemeSummary } from "./themeCards";
import {
  clearAllProjectThemes,
  clearProjectThemeOverride,
  getActiveProjectThemeContext,
  handleProjectThemesStorageEvent,
  markActiveProjectThemeContextProvisional,
  pruneProjectThemes,
  readProjectThemes,
  remapProjectThemeId,
  replaceProjectThemeMap,
  restoreProjectThemeEntries,
  setActiveProjectThemeContext,
  setLaunchProjectThemeHint,
  setProjectThemeOverride,
} from "./hooks/projectThemeStore";
import { getRenderedThemeSnapshot, refreshTheme } from "./hooks/useTheme";
import {
  canonicalGlobalThemeId,
  countAffectedProjectsForThemeRemoval,
  describeProjectThemeOverride,
  isProjectThemeBootPath,
  matchedProjectThemeStorageKey,
  normalizeProjectThemeBootPath,
  parseBootRouteProjectKeyMap,
  parseProjectThemeMap,
  PROJECT_THEME_ROUTES_STORAGE_KEY,
  PROJECT_THEMES_STORAGE_KEY,
  readBootRoutePath,
  readProjectThemeFromMap,
  remapProjectThemeMapId,
  resolveEffectiveThemeState,
  withBootRouteProjectKey,
  withProjectThemeEntries,
  withoutProjectThemeOverride,
  withProjectThemeOverride,
} from "./projectThemes";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  invalidateCustomThemes,
  OCEAN_THEME,
  T3_CHAT_THEME,
} from "./themePalette";

function stubStorageEnv(initialPathname = "/") {
  const stored = new Map<string, string>();
  const storageListeners = new Set<(event: StorageEvent) => void>();
  const location = { pathname: initialPathname, hash: "" };
  vi.stubGlobal("window", {
    location,
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        stored.set(key, value);
      },
      removeItem: (key: string) => {
        stored.delete(key);
      },
    },
    matchMedia: () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    addEventListener: (type: string, listener: EventListener) => {
      if (type === "storage") storageListeners.add(listener as (event: StorageEvent) => void);
    },
    removeEventListener: (type: string, listener: EventListener) => {
      if (type === "storage") storageListeners.delete(listener as (event: StorageEvent) => void);
    },
  });
  refreshTheme();
  clearAllProjectThemes();
  setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
  return {
    stored,
    location,
    dispatchStorage: (key: string | null) => {
      for (const listener of storageListeners) {
        listener({ key } as StorageEvent);
      }
    },
    dispose: () => {
      clearAllProjectThemes();
      setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
      vi.unstubAllGlobals();
    },
  };
}

describe("projectThemes pure helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    invalidateCustomThemes();
  });

  it("parses valid entries, normalizes legacy ids, and drops malformed entries", () => {
    expect(parseProjectThemeMap(null)).toEqual({});
    expect(parseProjectThemeMap("{bad json")).toEqual({});
    expect(parseProjectThemeMap("[]")).toEqual({});
    expect(
      parseProjectThemeMap(
        JSON.stringify({
          "env-a:/repo": { themeId: "t3-ocean", label: "  Ocean  " },
          "env-a:/stock": { themeId: "system" },
          "env-a:/empty": { themeId: "   " },
          "": { themeId: "ocean" },
          "env-a:/bad": "ocean",
        }),
      ),
    ).toEqual({
      "env-a:/repo": { themeId: "ocean", label: "Ocean" },
      "env-a:/stock": { themeId: "system" },
    });
  });

  it("classifies and normalizes boot paths across browser and hash history", () => {
    expect(readBootRoutePath({ pathname: "/env-1/thread-1", hash: "" })).toBe("/env-1/thread-1");
    expect(readBootRoutePath({ pathname: "/", hash: "#/env-1/thread-1?tab=diff" })).toBe(
      "/env-1/thread-1",
    );
    expect(readBootRoutePath({ pathname: "/", hash: "#/settings/appearance" })).toBe(
      "/settings/appearance",
    );

    expect(normalizeProjectThemeBootPath("/")).toBe("/");
    expect(normalizeProjectThemeBootPath("/env-1/thread-1")).toBe("/env-1/thread-1");
    expect(normalizeProjectThemeBootPath("/draft/draft-1")).toBeNull();
    expect(normalizeProjectThemeBootPath("/threads/env-1/thread-1")).toBe("/env-1/thread-1");
    expect(isProjectThemeBootPath("/settings/appearance")).toBe(false);
    expect(isProjectThemeBootPath("/projects/repo-a")).toBe(false);
    expect(isProjectThemeBootPath("/pull-requests")).toBe(false);
    expect(isProjectThemeBootPath("/welcome")).toBe(false);
  });

  it("reads, writes, clears, and restores overrides across physical member keys", () => {
    const physA = "env-a:/work/t3code";
    const physB = "env-b:/work/t3code";
    const physOther = "env-a:/work/other";
    const map = {
      [physA]: { themeId: "ember", label: "Ember" },
      [physOther]: { themeId: "ocean", label: "Ocean" },
    };

    expect(readProjectThemeFromMap(map, [physB, physA])).toEqual({
      themeId: "ember",
      label: "Ember",
    });
    expect(matchedProjectThemeStorageKey(map, [physB, physA])).toBe(physA);

    const updated = withProjectThemeOverride(map, [physA, physB], {
      themeId: "grove",
      label: "Grove",
    });
    expect(updated).toEqual({
      [physA]: { themeId: "grove", label: "Grove" },
      [physB]: { themeId: "grove", label: "Grove" },
      [physOther]: { themeId: "ocean", label: "Ocean" },
    });

    const afterClearA = withoutProjectThemeOverride(updated, [physA]);
    expect(afterClearA).toEqual({
      [physB]: { themeId: "grove", label: "Grove" },
      [physOther]: { themeId: "ocean", label: "Ocean" },
    });
    expect(withoutProjectThemeOverride(updated, ["env-missing:/none"])).toBeNull();

    expect(
      withProjectThemeEntries({ [physOther]: { themeId: "ocean", label: "Ocean" } }, [
        [physA, { themeId: "ember", label: "Ember" }],
        [physB, { themeId: "iris", label: "Iris" }],
      ]),
    ).toEqual({
      [physOther]: { themeId: "ocean", label: "Ocean" },
      [physA]: { themeId: "ember", label: "Ember" },
      [physB]: { themeId: "iris", label: "Iris" },
    });
  });

  it("maintains the unified boot-route map with pinned `/` and bounded thread LRU", () => {
    expect(parseBootRouteProjectKeyMap("{bad")).toEqual({});
    let map: Readonly<Record<string, string>> = {};
    map = withBootRouteProjectKey(map, "/", "env:/landing", 2) ?? map;
    map = withBootRouteProjectKey(map, "/env/t1", "env:/a", 2) ?? map;
    map = withBootRouteProjectKey(map, "/threads/env/t2", "env:/b", 2) ?? map;
    expect(map["/env/t2"]).toBe("env:/b");
    expect(withBootRouteProjectKey(map, "/env/t2", "env:/b", 2)).toBeNull();
    // Non-thread paths are ignored.
    expect(withBootRouteProjectKey(map, "/settings/projects", "env:/a", 2)).toBeNull();
    // Touching /env/t1 promotes it so /env/t2 evicts when /env/t3 arrives while `/` stays pinned.
    map = withBootRouteProjectKey(map, "/env/t1", "env:/a", 2) ?? map;
    map = withBootRouteProjectKey(map, "/env/t3", "env:/c", 2) ?? map;
    expect(map).toEqual({ "/": "env:/landing", "/env/t1": "env:/a", "/env/t3": "env:/c" });
    expect(withBootRouteProjectKey(map, "/env/t1", null, 2)).toEqual({
      "/": "env:/landing",
      "/env/t3": "env:/c",
    });
  });

  it("counts affected active project groups for theme removal across grouped checkouts, mixed survivors, and scratch", () => {
    const count = countAffectedProjectsForThemeRemoval({
      projectThemes: {
        "env-1:/repo": { themeId: "sunset", label: "Sunset" },
        "env-2:/repo": { themeId: "sunset", label: "Sunset" },
        "env-1:/mixed": { themeId: "sunset", label: "Sunset" },
        "env-2:/mixed": { themeId: "ocean", label: "Ocean" },
        __scratch__: { themeId: "sunset", label: "Sunset" },
        "env-orphan:/deleted": { themeId: "sunset", label: "Sunset" },
        "env-1:/shadow": { themeId: "published-shadow", label: "Published Shadow" },
      },
      groups: [
        { memberKeys: ["env-1:/repo", "env-2:/repo"] },
        // Mixed group keeps Ocean on its surviving checkout, so it does not revert to global.
        { memberKeys: ["env-1:/mixed", "env-2:/mixed"] },
        { memberKeys: ["__scratch__"] },
        { memberKeys: ["__scratch__"] },
      ],
      unresolvableRemovedIds: new Set(["sunset"]),
    });
    // 1 grouped repo + 1 deduplicated scratch = 2 (mixed survivor and orphaned key excluded).
    expect(count).toBe(2);
  });

  it("remaps theme IDs and updates fallback labels on in-place renames", () => {
    const initial = { "env-a:/repo": { themeId: "custom-1", label: "Old Name" } };
    expect(remapProjectThemeMapId(initial, "custom-1", "custom-1", "New Name")).toEqual({
      "env-a:/repo": { themeId: "custom-1", label: "New Name" },
    });
    expect(remapProjectThemeMapId(initial, "custom-1", "custom-1", "Old Name")).toBeNull();
    expect(remapProjectThemeMapId(initial, "custom-1", "custom-2", "Merged")).toEqual({
      "env-a:/repo": { themeId: "custom-2", label: "Merged" },
    });
  });

  it("resolves effective theme state for inherited, stock, single-mode, and missing overrides", () => {
    const stored = new Map<string, string>([
      [
        CUSTOM_THEMES_STORAGE_KEY,
        JSON.stringify([
          {
            id: "midnight",
            label: "Midnight",
            appearance: "dark",
            colors: { canvas: "#111111", text: "#eeeeee", accent: "#ff6600" },
          },
        ]),
      ],
    ]);
    vi.stubGlobal("window", {
      localStorage: { getItem: (key: string) => stored.get(key) ?? null },
    });
    invalidateCustomThemes();

    expect(
      resolveEffectiveThemeState({
        globalTheme: "t3-chat",
        globalHalves: { dark: "ember" },
        globalResolvedAppearance: "dark",
        overrideThemeId: null,
      }),
    ).toEqual({
      renderedTheme: "t3-chat",
      renderedHalves: { dark: "ember" },
      appliedOverrideId: null,
    });

    expect(
      resolveEffectiveThemeState({
        globalTheme: "ocean",
        globalHalves: { dark: "ember" },
        globalResolvedAppearance: "dark",
        overrideThemeId: "system",
      }),
    ).toEqual({
      renderedTheme: "system",
      renderedHalves: null,
      appliedOverrideId: "system",
    });

    expect(
      resolveEffectiveThemeState({
        globalTheme: "t3-chat",
        globalHalves: null,
        globalResolvedAppearance: "dark",
        overrideThemeId: "midnight",
      }),
    ).toEqual({
      renderedTheme: "midnight",
      renderedHalves: null,
      appliedOverrideId: "midnight",
    });

    expect(
      resolveEffectiveThemeState({
        globalTheme: "t3-chat",
        globalHalves: null,
        globalResolvedAppearance: "light",
        overrideThemeId: "midnight",
      }),
    ).toEqual({
      renderedTheme: "t3-chat",
      renderedHalves: null,
      appliedOverrideId: null,
    });

    expect(
      resolveEffectiveThemeState({
        globalTheme: "t3-chat",
        globalHalves: null,
        globalResolvedAppearance: "dark",
        overrideThemeId: "missing-theme",
      }),
    ).toEqual({
      renderedTheme: "t3-chat",
      renderedHalves: null,
      appliedOverrideId: null,
    });
  });

  it("describes overrides with built-in precedence over shadowed custom/environment definitions", () => {
    expect(describeProjectThemeOverride(null, "dark")).toEqual({
      kind: "inherited",
      appliesInCurrentAppearance: false,
    });
    expect(describeProjectThemeOverride({ themeId: "system" }, "dark")).toMatchObject({
      kind: "stock",
      themeId: "system",
      appliesInCurrentAppearance: true,
    });
    expect(describeProjectThemeOverride({ themeId: "gone", label: "Gone" }, "dark")).toEqual({
      kind: "unavailable",
      themeId: "gone",
      label: "Gone",
      appliesInCurrentAppearance: false,
    });

    expect(describeProjectThemeOverride({ themeId: "t3-chat-dark" }, "dark", [])).toMatchObject({
      kind: "theme",
      themeId: "t3-chat",
      label: "T3 Chat",
      appliesInCurrentAppearance: true,
    });
    expect(resolveGlobalThemeSummary("t3-chat-dark", null, [])).toMatchObject({
      label: "T3 Chat",
    });

    const streamed = { ...OCEAN_THEME, id: "streamed", label: "Streamed Night" };
    expect(describeProjectThemeOverride({ themeId: "streamed" }, "dark", [])).toMatchObject({
      kind: "unavailable",
    });
    expect(describeProjectThemeOverride({ themeId: "streamed" }, "dark", [streamed])).toMatchObject(
      { kind: "theme", themeId: "streamed", label: "Streamed Night" },
    );
    expect(resolveGlobalThemeSummary("streamed", null, [streamed]).label).toBe("Streamed Night");

    const shadowedOcean = { ...OCEAN_THEME, id: "ocean", label: "Fake Ocean" };
    expect(
      describeProjectThemeOverride({ themeId: "ocean" }, "dark", [shadowedOcean]),
    ).toMatchObject({ kind: "theme", themeId: "ocean", label: OCEAN_THEME.label });
    expect(resolveGlobalThemeSummary("ocean", null, [shadowedOcean]).label).toBe(OCEAN_THEME.label);
    // Standalone half validation ignores a dark-only half assigned to the light slot.
    const { variants: _variants, ...oceanWithoutVariants } = OCEAN_THEME;
    const darkOnly = {
      ...oceanWithoutVariants,
      id: "night-only",
      label: "Night Only",
      appearance: "dark" as const,
    };
    expect(resolveGlobalThemeSummary("t3-chat", { light: "night-only" }, [darkOnly]).label).toBe(
      T3_CHAT_THEME.label,
    );
  });

  it("computes canonical global ids and global theme summaries", () => {
    expect(canonicalGlobalThemeId("light", null, "light")).toBe("system");
    expect(canonicalGlobalThemeId(T3_CHAT_THEME.id, { dark: OCEAN_THEME.id }, "dark")).toBe(
      OCEAN_THEME.id,
    );
    expect(resolveGlobalThemeSummary("system", null).label).toBe("T3 Code");
    expect(resolveGlobalThemeSummary(T3_CHAT_THEME.id, null).label).toBe(T3_CHAT_THEME.label);
    const mixed = resolveGlobalThemeSummary(T3_CHAT_THEME.id, { dark: OCEAN_THEME.id });
    expect(mixed.label).toBe(`${T3_CHAT_THEME.label} / ${OCEAN_THEME.label}`);
    expect(mixed.previews.map((preview) => preview.mode)).toEqual(["light", "dark"]);
  });
});

describe("projectThemeStore", () => {
  it("writes member keys, preserves distinct per-checkout themes across grouping switches, and cleanly clears without resurrection", () => {
    const env = stubStorageEnv();
    try {
      const physA = "env-a:/work/t3code";
      const physB = "env-b:/work/t3code";

      expect(setProjectThemeOverride([physA], { themeId: "ocean", label: "Ocean" })).toBe(true);
      expect(setProjectThemeOverride([physB], { themeId: "ember", label: "Ember" })).toBe(true);
      expect(readProjectThemeFromMap(readProjectThemes(), [physA, physB])?.themeId).toBe("ocean");
      expect(readProjectThemeFromMap(readProjectThemes(), [physB, physA])?.themeId).toBe("ember");
      expect(readProjectThemes()).toEqual({
        [physA]: { themeId: "ocean", label: "Ocean" },
        [physB]: { themeId: "ember", label: "Ember" },
      });

      expect(clearProjectThemeOverride([physA])).toBe(true);
      expect(clearProjectThemeOverride([physB])).toBe(true);
      expect(readProjectThemes()).toEqual({});

      expect(setProjectThemeOverride([physA, physB], { themeId: "ember", label: "Ember" })).toBe(
        true,
      );
      expect(remapProjectThemeId("ember", "grove", "Grove")).toBe(true);
      expect(readProjectThemes()).toEqual({
        [physA]: { themeId: "grove", label: "Grove" },
        [physB]: { themeId: "grove", label: "Grove" },
      });
      expect(pruneProjectThemes(new Set(["grove"]))).toBe(true);
      expect(readProjectThemes()).toEqual({});
    } finally {
      env.dispose();
    }
  });

  it("updates unified route boot hints on same-project thread switches and preserves them from Settings overlays", () => {
    const env = stubStorageEnv("/env-1/thread-1");
    try {
      const physA = "env-a:/work/t3code";
      const physB = "env-b:/work/t3code";
      expect(setProjectThemeOverride([physA], { themeId: "ocean", label: "Ocean" })).toBe(true);
      expect(setProjectThemeOverride([physB], { themeId: "ember", label: "Ember" })).toBe(true);

      setActiveProjectThemeContext({
        keys: [physA, physB],
        name: "t3code",
        provisional: false,
      });
      expect(JSON.parse(env.stored.get(PROJECT_THEME_ROUTES_STORAGE_KEY) ?? "{}")).toEqual({
        "/env-1/thread-1": physA,
      });

      // Same-project thread navigation refreshes the route map with the new thread path.
      env.location.pathname = "/env-1/thread-2";
      setActiveProjectThemeContext({
        keys: [physA, physB],
        name: "t3code",
        provisional: false,
      });
      expect(JSON.parse(env.stored.get(PROJECT_THEME_ROUTES_STORAGE_KEY) ?? "{}")).toEqual({
        "/env-1/thread-1": physA,
        "/env-1/thread-2": physA,
      });

      // Visiting a thread whose project has no override yet still records its primary key once
      // overrides exist, so setting an override later boots cleanly on first reload.
      env.location.pathname = "/env-1/thread-3";
      setActiveProjectThemeContext({
        keys: ["env-a:/work/other"],
        name: "other",
        provisional: false,
      });
      expect(JSON.parse(env.stored.get(PROJECT_THEME_ROUTES_STORAGE_KEY) ?? "{}")).toEqual({
        "/env-1/thread-1": physA,
        "/env-1/thread-2": physA,
        "/env-1/thread-3": "env-a:/work/other",
      });

      // Editing from a Settings overlay must not record `/settings/projects` in the route map.
      env.location.pathname = "/settings/projects";
      expect(clearProjectThemeOverride([physA, physB])).toBe(true);
      expect(env.stored.has(PROJECT_THEME_ROUTES_STORAGE_KEY)).toBe(false);
    } finally {
      env.dispose();
    }
  });

  it("restores exact per-member entries on undo", () => {
    const env = stubStorageEnv("/env-1/thread-1");
    try {
      const physA = "env-a:/work/t3code";
      const physB = "env-b:/work/t3code";
      expect(
        restoreProjectThemeEntries([
          [physA, { themeId: "ocean", label: "Ocean" }],
          [physB, { themeId: "ember", label: "Ember" }],
        ]),
      ).toBe(true);
      expect(readProjectThemes()).toEqual({
        [physA]: { themeId: "ocean", label: "Ocean" },
        [physB]: { themeId: "ember", label: "Ember" },
      });
    } finally {
      env.dispose();
    }
  });

  it("preserves thread and `/` launch boot hints across provisional and recovery clears", () => {
    const env = stubStorageEnv("/env-1/thread-1");
    try {
      expect(setProjectThemeOverride(["env-1:/a"], { themeId: "ember", label: "Ember" })).toBe(
        true,
      );
      setLaunchProjectThemeHint("env-1:/landing");
      setActiveProjectThemeContext({
        keys: ["env-1:/a"],
        name: "A",
        provisional: false,
      });
      expect(JSON.parse(env.stored.get(PROJECT_THEME_ROUTES_STORAGE_KEY) ?? "{}")).toEqual({
        "/": "env-1:/landing",
        "/env-1/thread-1": "env-1:/a",
      });

      markActiveProjectThemeContextProvisional();
      expect(getActiveProjectThemeContext()?.provisional).toBe(true);
      expect(getRenderedThemeSnapshot().appliedOverrideId).toBe("ember");

      setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
      expect(getRenderedThemeSnapshot().appliedOverrideId).toBeNull();
      expect(JSON.parse(env.stored.get(PROJECT_THEME_ROUTES_STORAGE_KEY) ?? "{}")).toEqual({
        "/": "env-1:/landing",
        "/env-1/thread-1": "env-1:/a",
      });
    } finally {
      env.dispose();
    }
  });

  it("repaints on cross-tab storage updates without overwriting `/` launch hints and cleans routes when empty", () => {
    const env = stubStorageEnv("/env-1/thread-1");
    try {
      expect(setProjectThemeOverride(["env-1:/a"], { themeId: "ember", label: "Ember" })).toBe(
        true,
      );
      setLaunchProjectThemeHint("env-1:/landing");
      setActiveProjectThemeContext({
        keys: ["env-1:/a"],
        name: "A",
        provisional: false,
      });
      env.stored.set(
        PROJECT_THEMES_STORAGE_KEY,
        JSON.stringify({ "env-1:/a": { themeId: "ocean", label: "Ocean" } }),
      );
      handleProjectThemesStorageEvent(PROJECT_THEMES_STORAGE_KEY);
      expect(getRenderedThemeSnapshot().appliedOverrideId).toBe("ocean");
      expect(JSON.parse(env.stored.get(PROJECT_THEME_ROUTES_STORAGE_KEY) ?? "{}")["/"]).toBe(
        "env-1:/landing",
      );

      expect(replaceProjectThemeMap({})).toBe(true);
      expect(env.stored.has(PROJECT_THEME_ROUTES_STORAGE_KEY)).toBe(false);
    } finally {
      env.dispose();
    }
  });
});
