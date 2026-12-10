import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

const server = vi.hoisted(() => ({
  settings: null as unknown as import("effect/reactivity").Atom.Writable<ServerSettings>,
}));
vi.mock(import("../state/server"), async () => {
  const { Atom } = await import("effect/reactivity");
  const { DEFAULT_SERVER_SETTINGS } = await import("@t3tools/contracts");
  server.settings = Atom.make<ServerSettings>(DEFAULT_SERVER_SETTINGS);
  const nightfall = {
    id: "nightfall",
    name: "Nightfall",
    appearance: "dark",
    canvas: "#1a1b26",
    accent: "#7aa2f7",
  } as const;
  return {
    themeServerSettingsAtom: server.settings,
    themeServerEnvironmentThemesAtom: Atom.make([nightfall]),
  } as never;
});
vi.mock(import("../state/primaryEnvironment"), async () => {
  const { Atom } = await import("effect/reactivity");
  return { localEnvironmentIdAtom: Atom.make("env-1") } as never;
});

import { appAtomRegistry } from "../rpc/atomRegistry";
import { toastManager } from "../components/ui/toast";
import { THEME_APPEARANCE_MODE_STORAGE_KEY } from "../themePalette";
import {
  defaultThemeGeneration,
  defaultThemeToApply,
  startDefaultThemeAdoption,
} from "./useDefaultTheme";
import {
  clearAllProjectThemes,
  setActiveProjectThemeContext,
  setProjectThemeOverride,
} from "./projectThemeStore";
import { getRenderedThemeSnapshot, getThemeSnapshot, refreshTheme } from "./useTheme";

const BASE = {
  environmentId: "env-1",
  defaultTheme: "nightfall",
  defaultThemeSetAt: "2026-08-28T00:00:00.000Z",
  appliedGeneration: null,
  resolves: true,
} as const;

describe("default theme adoption", () => {
  it("does not replay a generation it already applied", () => {
    const generation = defaultThemeGeneration(BASE.defaultTheme, BASE.defaultThemeSetAt);
    expect(defaultThemeToApply({ ...BASE, appliedGeneration: generation })).toBe(null);
  });
});

describe("adopting both defaults together", () => {
  const stubWindowStorage = (
    setItem?: (store: Map<string, string>, key: string, value: string) => void,
  ) => {
    const store = new Map<string, string>([[THEME_APPEARANCE_MODE_STORAGE_KEY, "light"]]);
    vi.stubGlobal("window", {
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) =>
          setItem ? setItem(store, key, value) : store.set(key, value),
        removeItem: (key: string) => store.delete(key),
      },
    });
    refreshTheme();
  };

  const adopt = (
    defaults: Pick<
      ServerSettings,
      "defaultTheme" | "defaultThemeSetAt" | "defaultAppearance" | "defaultAppearanceSetAt"
    >,
  ) => {
    stubWindowStorage();
    appAtomRegistry.set(server.settings, { ...DEFAULT_SERVER_SETTINGS, ...defaults });
    const stop = startDefaultThemeAdoption();
    try {
      const { theme, appearanceMode } = getThemeSnapshot();
      return { theme, appearanceMode };
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  };

  it.each([
    {
      name: "a newer single-appearance theme keeps its mode",
      defaultTheme: "nightfall",
      defaultAppearance: "light" as const,
      defaultAppearanceSetAt: "2026-11-13T09:00:00.000Z",
      expected: { theme: "nightfall", appearanceMode: "dark" },
    },
  ])("$name", ({ expected, name: _name, ...defaults }) => {
    expect(adopt({ ...defaults, defaultThemeSetAt: "2026-11-13T10:00:00.000Z" })).toEqual(expected);
  });

  it("preserves per-project overrides on default-theme adoption and offers a masked-global toast when settled", () => {
    const addSpy = vi.spyOn(toastManager, "add").mockReturnValue("toast-1");
    const closeSpy = vi.spyOn(toastManager, "close").mockImplementation(() => {});
    stubWindowStorage();
    try {
      setProjectThemeOverride(["env-1:/demo"], { themeId: "ocean", label: "Ocean" });
      setActiveProjectThemeContext({
        keys: ["env-1:/demo"],
        name: "Demo",
        provisional: false,
      });

      appAtomRegistry.set(server.settings, {
        ...DEFAULT_SERVER_SETTINGS,
        defaultTheme: "nightfall",
        defaultThemeSetAt: "2026-11-13T10:00:00.000Z",
      });
      const stop = startDefaultThemeAdoption();
      try {
        // Adoption updates the global theme without deleting the project override.
        expect(getThemeSnapshot().theme).toBe("nightfall");
        expect(getRenderedThemeSnapshot().appliedOverrideId).toBe("ocean");
        expect(addSpy).toHaveBeenCalledTimes(1);
        const toastArg = addSpy.mock.calls[0]?.[0] as {
          readonly actionProps?: { readonly children?: string; readonly onClick?: () => void };
        };
        expect(toastArg.actionProps?.children).toBe("Use global theme in Demo");

        // Opting in via the toast button clears the override so the new global theme shows.
        toastArg.actionProps?.onClick?.();
        expect(closeSpy).toHaveBeenCalledWith("toast-1");
        expect(getRenderedThemeSnapshot().appliedOverrideId).toBeNull();
      } finally {
        stop();
      }
    } finally {
      clearAllProjectThemes();
      setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
      addSpy.mockRestore();
      closeSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
