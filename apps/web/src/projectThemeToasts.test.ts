import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { toastManager } from "./components/ui/toast";
import {
  clearAllProjectThemes,
  clearRemovedProjectThemeKey,
  readProjectThemes,
  setActiveProjectThemeContext,
  setProjectThemeOverride,
} from "./hooks/projectThemeStore";
import {
  getRenderedThemeSnapshot,
  refreshTheme,
  setAppearanceMode,
  setTheme,
} from "./hooks/useTheme";
import {
  applyProjectThemeOverrideWithFeedback,
  notifyGlobalThemeMasked,
  resetProjectThemeOverrideWithUndo,
} from "./projectThemeToasts";
import { invalidateCustomThemes } from "./themePalette";

function stubBrowserEnv(options?: { readonly failWrites?: boolean }) {
  const stored = new Map<string, string>();
  vi.stubGlobal("window", {
    location: { pathname: "/env-1/thread-1", hash: "" },
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (options?.failWrites) throw new Error("quota exceeded");
        stored.set(key, value);
      },
      removeItem: (key: string) => {
        if (options?.failWrites) throw new Error("quota exceeded");
        stored.delete(key);
      },
    },
    matchMedia: () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  invalidateCustomThemes();
  refreshTheme();
  return {
    stored,
    dispose: () => {
      invalidateCustomThemes();
      vi.unstubAllGlobals();
    },
  };
}

describe("projectThemeToasts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("saves overrides and shows opposite-appearance guidance only for single-mode themes in the other mode", () => {
    const env = stubBrowserEnv();
    const addSpy = vi.spyOn(toastManager, "add").mockReturnValue("toast-1");
    try {
      expect(
        applyProjectThemeOverrideWithFeedback({
          projectKeys: ["env-1:/a"],
          projectName: "Alpha",
          themeId: "ocean",
          themeLabel: "Ocean",
          modes: ["light", "dark"],
          resolvedAppearance: "dark",
        }),
      ).toBe(true);
      expect(addSpy).not.toHaveBeenCalled();

      expect(
        applyProjectThemeOverrideWithFeedback({
          projectKeys: ["env-1:/a"],
          projectName: "Alpha",
          themeId: "candlelight",
          themeLabel: "Candlelight",
          modes: ["dark"],
          resolvedAppearance: "light",
        }),
      ).toBe(true);
      expect(addSpy).toHaveBeenCalledTimes(1);
      expect(addSpy.mock.calls[0]?.[0]).toMatchObject({
        type: "info",
        title: "Alpha set to Candlelight",
        description: "Applies when T3 Code is in dark mode.",
      });
    } finally {
      clearAllProjectThemes();
      env.dispose();
    }
  });

  it("surfaces a save-failure error toast when localStorage throws", () => {
    const env = stubBrowserEnv({ failWrites: true });
    const addSpy = vi.spyOn(toastManager, "add").mockReturnValue("toast-err");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(
        applyProjectThemeOverrideWithFeedback({
          projectKeys: ["env-1:/a"],
          projectName: "Alpha",
          themeId: "ocean",
          themeLabel: "Ocean",
          modes: ["light", "dark"],
          resolvedAppearance: "dark",
        }),
      ).toBe(false);
      expect(addSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: "Couldn't save theme selection",
        }),
      );
    } finally {
      errorSpy.mockRestore();
      env.dispose();
    }
  });

  it("resets all project member keys with an Undo toast that restores exact per-member entries", () => {
    const env = stubBrowserEnv();
    const addSpy = vi.spyOn(toastManager, "add").mockReturnValue("toast-undo");
    const closeSpy = vi.spyOn(toastManager, "close").mockImplementation(() => {});
    try {
      setProjectThemeOverride(["env-1:/repo"], { themeId: "ocean", label: "Ocean" });
      setProjectThemeOverride(["env-2:/repo"], { themeId: "ember", label: "Ember" });
      setProjectThemeOverride(["env-1:/other"], { themeId: "grove", label: "Grove" });

      expect(
        resetProjectThemeOverrideWithUndo({
          projectKeys: ["env-1:/repo", "env-2:/repo"],
          projectName: "Repo",
        }),
      ).toBe(true);
      expect(readProjectThemes()).toEqual({
        "env-1:/other": { themeId: "grove", label: "Grove" },
      });

      const toastArg = addSpy.mock.calls[0]?.[0] as {
        readonly title?: string;
        readonly description?: string;
        readonly actionProps?: { readonly children?: string; readonly onClick?: () => void };
      };
      expect(toastArg.title).toBe("Repo reset to global theme");
      expect(toastArg.description).toBe("Was Ocean.");
      expect(toastArg.actionProps?.children).toBe("Undo");
      toastArg.actionProps?.onClick?.();

      expect(closeSpy).toHaveBeenCalledWith("toast-undo");
      expect(readProjectThemes()).toEqual({
        "env-1:/other": { themeId: "grove", label: "Grove" },
        "env-1:/repo": { themeId: "ocean", label: "Ocean" },
        "env-2:/repo": { themeId: "ember", label: "Ember" },
      });

      // Undo must not overwrite a newer override set after the reset.
      expect(
        resetProjectThemeOverrideWithUndo({
          projectKeys: ["env-1:/repo"],
          projectName: "Repo",
        }),
      ).toBe(true);
      setProjectThemeOverride(["env-1:/repo"], { themeId: "iris", label: "Iris" });
      const secondUndo = addSpy.mock.calls[1]?.[0] as {
        readonly actionProps?: { readonly onClick?: () => void };
      };
      secondUndo.actionProps?.onClick?.();
      expect(readProjectThemes()["env-1:/repo"]).toEqual({ themeId: "iris", label: "Iris" });
    } finally {
      clearAllProjectThemes();
      env.dispose();
    }
  });

  it("handles masked-global toasts across editedMode, same-theme suppression, and clear action", () => {
    const env = stubBrowserEnv();
    const addSpy = vi.spyOn(toastManager, "add").mockReturnValue("toast-masked");
    const closeSpy = vi.spyOn(toastManager, "close").mockImplementation(() => {});
    try {
      setAppearanceMode("dark");
      setTheme("t3-chat");
      setProjectThemeOverride(["env-1:/a"], { themeId: "ocean", label: "Ocean" });
      setActiveProjectThemeContext({
        keys: ["env-1:/a"],
        name: "Alpha",
        provisional: false,
      });

      expect(notifyGlobalThemeMasked({ newGlobalLabel: "Ember", editedMode: "light" })).toBe(false);

      setTheme("ocean");
      expect(notifyGlobalThemeMasked({ newGlobalLabel: "Ocean" })).toBe(false);

      setTheme("grove");
      expect(notifyGlobalThemeMasked({ newGlobalLabel: "Grove" })).toBe(true);
      const clearToast = addSpy.mock.calls[0]?.[0] as {
        readonly id?: string;
        readonly actionProps?: { readonly children?: string; readonly onClick?: () => void };
      };
      expect(clearToast.id).toBe("global-theme-masked");
      expect(clearToast.actionProps?.children).toBe("Use global theme in Alpha");
      clearToast.actionProps?.onClick?.();
      expect(closeSpy).toHaveBeenCalledWith("toast-masked");
      expect(readProjectThemes()).toEqual({});
      expect(getRenderedThemeSnapshot().appliedOverrideId).toBeNull();
      const undoToast = addSpy.mock.calls[1]?.[0] as {
        readonly title?: string;
        readonly actionProps?: { readonly children?: string; readonly onClick?: () => void };
      };
      expect(undoToast.title).toBe("Alpha reset to global theme");
      expect(undoToast.actionProps?.children).toBe("Undo");
      undoToast.actionProps?.onClick?.();
      expect(readProjectThemes()).toEqual({ "env-1:/a": { themeId: "ocean", label: "Ocean" } });
    } finally {
      clearAllProjectThemes();
      setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
      env.dispose();
    }
  });

  it("carries a deleted checkout's override onto surviving sibling checkouts when none have their own", () => {
    const env = stubBrowserEnv();
    try {
      setProjectThemeOverride(["env-1:/repo"], { themeId: "ocean", label: "Ocean" });
      expect(clearRemovedProjectThemeKey("env-1:/repo", ["env-2:/repo"])).toBe(true);
      expect(readProjectThemes()).toEqual({
        "env-2:/repo": { themeId: "ocean", label: "Ocean" },
      });

      // When a sibling already has its own override, deletion leaves the sibling untouched.
      setProjectThemeOverride(["env-1:/repo"], { themeId: "ember", label: "Ember" });
      expect(clearRemovedProjectThemeKey("env-1:/repo", ["env-2:/repo"])).toBe(true);
      expect(readProjectThemes()).toEqual({
        "env-2:/repo": { themeId: "ocean", label: "Ocean" },
      });

      // Removing the last checkout deletes the entry cleanly.
      expect(clearRemovedProjectThemeKey("env-2:/repo", [])).toBe(true);
      expect(readProjectThemes()).toEqual({});
    } finally {
      clearAllProjectThemes();
      env.dispose();
    }
  });
});
