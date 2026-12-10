import { describe, expect, it, vi } from "vite-plus/test";

import indexHtml from "../index.html?raw";
import projectThemesSource from "./projectThemes.ts?raw";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  getThemeColorsForMode,
  invalidateCustomThemes,
  isKnownThemePreference,
  resolveThemeAppearance,
  T3_CHAT_THEME,
  EMBER_THEME,
  GROVE_THEME,
  IRIS_THEME,
  OCEAN_THEME,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_FOLLOW_SYSTEM_STORAGE_KEY,
  THEME_HALVES_STORAGE_KEY,
  toCanonicalThemeColor,
} from "./themePalette";
import {
  isProjectThemeBootPath,
  normalizeProjectThemeBootPath,
  PROJECT_THEME_ROUTES_STORAGE_KEY,
  PROJECT_THEMES_STORAGE_KEY,
} from "./projectThemes";

const THEME_STORAGE_KEY = "t3code:theme";
const ENVIRONMENT_THEMES_STORAGE_KEY = "t3code:environment-themes:v1";

const bootScript = (() => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error("Could not find the inline boot script in index.html");
  return match[1];
})();

type BootResult = {
  isDark: boolean;
  themeId: string | undefined;
  themeSelected: string | undefined;
  backgroundColor: string;
  bootVariables: Record<string, string>;
  metaContent: string | null;
};

function runBootScript(options: {
  storage?: Record<string, string>;
  sessionStorage?: Record<string, string>;
  storageThrows?: boolean;
  prefersDark: boolean;
  pathname?: string;
  hash?: string;
}): BootResult {
  const classes = new Set<string>();
  const bootVariables: Record<string, string> = {};
  const meta = {
    content: null as string | null,
    setAttribute(_name: string, value: string) {
      this.content = value;
    },
  };
  const documentElement = {
    dataset: {} as Record<string, string | undefined>,
    classList: {
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !classes.has(name);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
    },
    style: {
      backgroundColor: "",
      setProperty: (name: string, value: string) => {
        bootVariables[name] = value;
      },
    },
  };
  const fakeDocument = {
    documentElement,
    querySelectorAll: (selector: string) => (selector === 'meta[name="theme-color"]' ? [meta] : []),
  };
  const fakeWindow = {
    location: {
      pathname: options.pathname ?? "/",
      hash: options.hash ?? "",
    },
    localStorage: {
      getItem: (key: string): string | null => {
        if (options.storageThrows) throw new Error("storage blocked");
        return options.storage?.[key] ?? null;
      },
    },
    sessionStorage: {
      getItem: (key: string): string | null => {
        if (options.storageThrows) throw new Error("storage blocked");
        return options.sessionStorage?.[key] ?? null;
      },
    },
    matchMedia: () => ({ matches: options.prefersDark }),
  };

  const fakeCss = {
    supports: (property: string, value: string) =>
      property === "color" && toCanonicalThemeColor(value) !== null,
  };

  new Function("window", "document", "CSS", bootScript)(fakeWindow, fakeDocument, fakeCss);

  return {
    isDark: classes.has("dark"),
    themeId: documentElement.dataset.themeId,
    themeSelected: documentElement.dataset.themeSelected,
    backgroundColor: documentElement.style.backgroundColor,
    bootVariables,
    metaContent: meta.content,
  };
}

function runtimeResolvedAppearance(
  storage: Record<string, string>,
  prefersDark: boolean,
): "light" | "dark" {
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
    matchMedia: () => ({ matches: prefersDark }),
  });
  invalidateCustomThemes();
  try {
    const raw = storage[THEME_STORAGE_KEY] ?? null;
    const theme = raw !== null && isKnownThemePreference(raw) ? raw : "system";
    const followRaw = storage[THEME_FOLLOW_SYSTEM_STORAGE_KEY] ?? null;
    const appearanceRaw = storage[THEME_APPEARANCE_MODE_STORAGE_KEY] ?? null;
    const appearanceMode =
      appearanceRaw === "light" || appearanceRaw === "dark" || appearanceRaw === "system"
        ? appearanceRaw
        : followRaw === "true"
          ? "system"
          : followRaw === "false"
            ? null
            : theme === "system"
              ? "system"
              : null;
    const followSystem = appearanceMode === "system";
    return resolveThemeAppearance(theme, prefersDark, followSystem, appearanceMode ?? undefined);
  } finally {
    vi.unstubAllGlobals();
    invalidateCustomThemes();
  }
}

const ROSEWOOD_DUAL = {
  id: "rosewood",
  label: "Rosewood",
  appearance: "light",
  colors: { canvas: "#f8fbff", text: "#10243d", accent: "#5b6cff" },
  variants: { dark: { canvas: "#101827", text: "#eef5ff", accent: "#7c93ff" } },
};
const CHARCOAL_DARK_ONLY = {
  id: "charcoal",
  label: "Charcoal",
  appearance: "dark",
  colors: { canvas: "#1c1210", text: "#ffe8d9", accent: "#ff7a45" },
};

describe("index.html boot script", () => {
  const parityCases: ReadonlyArray<{
    name: string;
    storage: Record<string, string>;
    prefersDark: boolean;
  }> = [
    { name: "no stored preference on a dark OS", storage: {}, prefersDark: true },
    {
      name: "T3 Chat follows a dark OS",
      storage: { [THEME_STORAGE_KEY]: "t3-chat", [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true" },
      prefersDark: true,
    },
    {
      name: "an explicit global dark mode applies to T3 Chat",
      storage: {
        [THEME_STORAGE_KEY]: "t3-chat",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "false",
      },
      prefersDark: false,
    },
    {
      name: "a dual-mode custom theme follows the OS",
      storage: {
        [THEME_STORAGE_KEY]: "rosewood",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([ROSEWOOD_DUAL]),
      },
      prefersDark: true,
    },
    {
      name: "a dark-only custom theme stays dark on a light OS",
      storage: {
        [THEME_STORAGE_KEY]: "charcoal",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([CHARCOAL_DARK_ONLY]),
      },
      prefersDark: false,
    },
    {
      name: "follow-system off keeps an explicit light preference on a dark OS",
      storage: { [THEME_STORAGE_KEY]: "light", [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "false" },
      prefersDark: true,
    },
    {
      name: "a bare dark preference stays dark on a light OS",
      storage: { [THEME_STORAGE_KEY]: "dark" },
      prefersDark: false,
    },
  ];

  it.each(parityCases)("matches the runtime appearance: $name", ({ storage, prefersDark }) => {
    const boot = runBootScript({ storage, prefersDark });
    expect(boot.isDark).toBe(runtimeResolvedAppearance(storage, prefersDark) === "dark");
  });

  it("keeps every built-in boot splash in sync with the real palettes", () => {
    for (const theme of [T3_CHAT_THEME, GROVE_THEME, OCEAN_THEME, EMBER_THEME, IRIS_THEME]) {
      expect(theme.appearance).toBe("light");
      for (const mode of ["light", "dark"] as const) {
        const colors = getThemeColorsForMode(theme, mode);
        expect(colors).not.toBeNull();
        const boot = runBootScript({
          storage: {
            [THEME_STORAGE_KEY]: theme.id,
            [THEME_APPEARANCE_MODE_STORAGE_KEY]: mode,
          },
          prefersDark: mode === "dark",
        });
        expect(boot.themeId).toBe(theme.id);
        expect(boot.isDark).toBe(mode === "dark");
        expect(boot.bootVariables["--boot-background"]).toBe(colors!.canvas);
        expect(boot.bootVariables["--boot-foreground"]).toBe(colors!.text);
        expect(boot.bootVariables["--boot-accent"]).toBe(colors!.accent);
        expect(boot.backgroundColor).toBe(colors!.chrome);
        expect(boot.metaContent).toBe(colors!.chrome);
      }
    }
  });

  it("applies a saved project theme override on cold boot for built-in, custom, and environment themes", () => {
    const oceanDark = getThemeColorsForMode(OCEAN_THEME, "dark")!;
    const builtInBoot = runBootScript({
      storage: {
        [THEME_STORAGE_KEY]: "t3-chat",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
        [PROJECT_THEME_ROUTES_STORAGE_KEY]: JSON.stringify({ "/": "repo:a" }),
        [PROJECT_THEMES_STORAGE_KEY]: JSON.stringify({
          "repo:a": { themeId: "ocean", label: "Ocean" },
        }),
      },
      prefersDark: true,
    });
    expect(builtInBoot.themeId).toBe("ocean");
    expect(builtInBoot.isDark).toBe(true);
    expect(builtInBoot.themeSelected).toBe("true");
    expect(builtInBoot.bootVariables["--boot-background"]).toBe(oceanDark.canvas);
    expect(builtInBoot.backgroundColor).toBe(oceanDark.chrome);
    expect(builtInBoot.metaContent).toBe(oceanDark.chrome);

    const envBoot = runBootScript({
      storage: {
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
        [PROJECT_THEME_ROUTES_STORAGE_KEY]: JSON.stringify({ "/": "repo:env" }),
        [PROJECT_THEMES_STORAGE_KEY]: JSON.stringify({
          "repo:env": { themeId: "charcoal", label: "Charcoal" },
        }),
        [ENVIRONMENT_THEMES_STORAGE_KEY]: JSON.stringify([
          {
            ...CHARCOAL_DARK_ONLY,
            colors: { ...CHARCOAL_DARK_ONLY.colors, chrome: "#150e0c" },
          },
        ]),
      },
      prefersDark: true,
    });
    expect(envBoot.themeId).toBe("charcoal");
    expect(envBoot.themeSelected).toBe("true");
    expect(envBoot.bootVariables["--boot-background"]).toBe(CHARCOAL_DARK_ONLY.colors.canvas);
    expect(envBoot.backgroundColor).toBe("#150e0c");
    expect(envBoot.metaContent).toBe("#150e0c");

    const customOppositeMode = runBootScript({
      storage: {
        [THEME_STORAGE_KEY]: "t3-chat",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "light",
        [PROJECT_THEME_ROUTES_STORAGE_KEY]: JSON.stringify({ "/": "repo:dark-only" }),
        [PROJECT_THEMES_STORAGE_KEY]: JSON.stringify({
          "repo:dark-only": { themeId: "charcoal", label: "Charcoal" },
        }),
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([CHARCOAL_DARK_ONLY]),
      },
      prefersDark: false,
    });
    expect(customOppositeMode.themeId).toBe("t3-chat");
    expect(customOppositeMode.isDark).toBe(false);
  });

  it("applies a stock Default project override over a themed global and global halves", () => {
    const boot = runBootScript({
      storage: {
        [THEME_STORAGE_KEY]: "ocean",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
        [THEME_HALVES_STORAGE_KEY]: JSON.stringify({ dark: "ember" }),
        [PROJECT_THEME_ROUTES_STORAGE_KEY]: JSON.stringify({ "/": "repo:stock" }),
        [PROJECT_THEMES_STORAGE_KEY]: JSON.stringify({
          "repo:stock": { themeId: "system", label: "Default" },
        }),
      },
      prefersDark: true,
    });
    expect(boot.themeId).toBeUndefined();
    expect(boot.isDark).toBe(true);
    expect(boot.themeSelected).toBe("true");
    expect(boot.bootVariables).toEqual({
      "--boot-background": "#000000",
      "--boot-foreground": "#f5f5f5",
      "--boot-accent": "#818cf8",
    });
    expect(boot.backgroundColor).toBe("#000000");
    expect(boot.metaContent).toBe("#000000");
  });

  it("matches route classification and `/threads/` normalization across browser and hash history", () => {
    const baseStorage = {
      [THEME_STORAGE_KEY]: "t3-chat",
      [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
      [PROJECT_THEMES_STORAGE_KEY]: JSON.stringify({
        "repo:a": { themeId: "ocean", label: "Ocean" },
        "repo:b": { themeId: "ember", label: "Ember" },
      }),
    };

    const routeTable: ReadonlyArray<readonly [path: string, expectOverride: boolean]> = [
      ["/", true],
      ["/env-1/thread-1", true],
      ["/draft/abc", false],
      ["/threads/env-1/thread-1", true],
      ["/pull-requests", false],
      ["/pull-requests/123", false],
      ["/issues", false],
      ["/issues/42", false],
      ["/workflows", false],
      ["/workflows/1", false],
      ["/settings", false],
      ["/settings/appearance", false],
      ["/projects/repo-a", false],
      ["/linked/a/b/c", false],
      ["/usage", false],
      ["/new", false],
      ["/pair", false],
      ["/connect", false],
      ["/connect-agent", false],
      ["/approve-agent", false],
      ["/guest", false],
      ["/welcome", false],
    ];

    for (const [pathname, expectOverride] of routeTable) {
      const normalized = normalizeProjectThemeBootPath(pathname);
      const storage = {
        ...baseStorage,
        [PROJECT_THEME_ROUTES_STORAGE_KEY]: JSON.stringify({
          [normalized ?? pathname]: "repo:a",
        }),
      };
      const expectedTheme = expectOverride ? "ocean" : "t3-chat";
      expect(isProjectThemeBootPath(pathname), pathname).toBe(expectOverride);
      expect(runBootScript({ storage, prefersDark: true, pathname }).themeId, pathname).toBe(
        expectedTheme,
      );
      expect(
        runBootScript({
          storage,
          prefersDark: true,
          pathname: "/",
          hash: `#${pathname}`,
        }).themeId,
        `hash #${pathname}`,
      ).toBe(expectedTheme);
    }

    const sharedRouteStorage = {
      ...baseStorage,
      [PROJECT_THEME_ROUTES_STORAGE_KEY]: JSON.stringify({
        "/": "repo:a",
        "/env-1/thread-known": "repo:b",
      }),
    };
    // `/` uses the landing hint; known thread routes (including `/threads/` deep links) use their own hint; unknown/inherited threads stay global.
    expect(
      runBootScript({ storage: sharedRouteStorage, prefersDark: true, pathname: "/" }).themeId,
    ).toBe("ocean");
    expect(
      runBootScript({
        storage: sharedRouteStorage,
        prefersDark: true,
        pathname: "/env-1/thread-known",
      }).themeId,
    ).toBe("ember");
    expect(
      runBootScript({
        storage: sharedRouteStorage,
        prefersDark: true,
        pathname: "/threads/env-1/thread-known",
      }).themeId,
    ).toBe("ember");
    expect(
      runBootScript({
        storage: sharedRouteStorage,
        prefersDark: true,
        pathname: "/env-1/thread-inherited",
      }).themeId,
    ).toBe("t3-chat");

    // Corrupted prototype-property theme IDs are ignored safely.
    expect(
      runBootScript({
        storage: {
          ...sharedRouteStorage,
          [PROJECT_THEMES_STORAGE_KEY]: JSON.stringify({
            "repo:b": { themeId: "constructor" },
          }),
        },
        prefersDark: true,
        pathname: "/env-1/thread-known",
      }).themeId,
    ).toBe("t3-chat");
  });

  it("classifies every route file in apps/web/src/routes consistently between projectThemes and index.html", () => {
    const htmlPrefixesMatch = bootScript.match(/const nonThreadPrefixes = \{([\s\S]*?)\};/);
    const tsPrefixesMatch = projectThemesSource.match(
      /const NON_THREAD_ROUTE_PREFIXES = new Set\(\[([\s\S]*?)\]\);/,
    );
    expect(htmlPrefixesMatch?.[1]).toBeTruthy();
    expect(tsPrefixesMatch?.[1]).toBeTruthy();
    const htmlPrefixes = [...htmlPrefixesMatch![1]!.matchAll(/["']?([\w-]+)["']?\s*:\s*true/g)]
      .map((match) => match[1]!)
      .sort();
    const tsPrefixes = [...tsPrefixesMatch![1]!.matchAll(/"([\w-]+)"/g)]
      .map((match) => match[1]!)
      .sort();
    expect(htmlPrefixes).toEqual(tsPrefixes);

    const routeFiles = Object.keys(import.meta.glob("./routes/*.tsx"))
      .map((path) => path.replace(/^\.\/routes\//, ""))
      .sort();
    const layoutOnlyFiles = new Set(["__root.tsx", "_chat.tsx", "_chat.settings.tsx"]);
    const projectThemeRouteFiles = new Set([
      "_chat.index.tsx",
      "_chat.$environmentId.$threadId.tsx",
      "threads.$environmentId.$threadId.tsx",
    ]);

    for (const file of routeFiles) {
      if (layoutOnlyFiles.has(file)) continue;
      const stem = file.replace(/\.tsx$/, "");
      const rawSegments = stem.split(".").filter((segment) => !segment.startsWith("_"));
      const pathname =
        rawSegments.length === 1 && rawSegments[0] === "index"
          ? "/"
          : `/${rawSegments.map((segment) => (segment.startsWith("$") ? "sample" : segment)).join("/")}`;
      const expectOverride = projectThemeRouteFiles.has(file);
      const normalized = normalizeProjectThemeBootPath(pathname);
      const storage = {
        "t3code:theme": "t3-chat",
        [PROJECT_THEMES_STORAGE_KEY]: JSON.stringify({ "repo:a": { themeId: "ocean" } }),
        [PROJECT_THEME_ROUTES_STORAGE_KEY]: JSON.stringify({
          [normalized ?? pathname]: "repo:a",
        }),
      };
      expect(isProjectThemeBootPath(pathname), `${file} -> ${pathname}`).toBe(expectOverride);
      expect(
        runBootScript({ storage, prefersDark: true, pathname }).themeId,
        `index.html ${file} -> ${pathname}`,
      ).toBe(expectOverride ? "ocean" : "t3-chat");
    }
  });
});
