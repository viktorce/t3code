import { useLocation } from "@tanstack/react-router";
import { msg } from "gt-react";
import { lazy, Suspense, useSyncExternalStore } from "react";

import {
  readProjectThemes,
  remapProjectThemeId,
  replaceProjectThemeMap,
} from "../../hooks/projectThemeStore";
import { useRenderedTheme, useTheme } from "../../hooks/useTheme";
import { m } from "../../i18n/messages";
import { notifyGlobalThemeMasked } from "../../projectThemeToasts";
import {
  getThemeDefinition,
  subscribeToCustomThemes,
  type ThemeAppearance,
  type ThemeDefinition,
} from "../../themePalette";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useThemeEditorStore } from "./themeEditorStore";

const ThemeEditorPanel = lazy(() =>
  import("./ThemeEditorPanel").then((module) => ({ default: module.ThemeEditorPanel })),
);

function useThemeDefinition(id: string | null | undefined) {
  return useSyncExternalStore(
    subscribeToCustomThemes,
    () => (id ? (getThemeDefinition(id) ?? null) : null),
    () => null,
  );
}

export function ThemeEditorHost() {
  const session = useThemeEditorStore((store) => store.session);
  const closeThemeEditor = useThemeEditorStore((store) => store.closeThemeEditor);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { theme, setTheme, themeHalves, refreshTheme } = useTheme();
  const renderedTheme = useRenderedTheme();
  const editingTheme = useThemeDefinition(session?.editingThemeId);
  const seedTheme = useThemeDefinition(session?.seedThemeId);

  if (!session) return null;

  const handleSaved = (
    savedTheme: ThemeDefinition,
    { created, mergedAppearance }: { created: boolean; mergedAppearance?: ThemeAppearance },
  ) => {
    const showSaveError = () => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not save your theme")),
          description: m(msg("Browser storage is unavailable, so the change was not kept.")),
        }),
      );
    };

    if (mergedAppearance) {
      const previousProjectThemes = readProjectThemes();
      const needsProjectRemap = Boolean(session.editingThemeId);
      if (
        needsProjectRemap &&
        session.editingThemeId &&
        !remapProjectThemeId(session.editingThemeId, savedTheme.id, savedTheme.label)
      ) {
        showSaveError();
        return false;
      }
      if (!setTheme(savedTheme.id)) {
        if (needsProjectRemap) replaceProjectThemeMap(previousProjectThemes);
        showSaveError();
        return false;
      }
      if (pathname !== "/settings/appearance") {
        notifyGlobalThemeMasked({ newGlobalLabel: savedTheme.label });
      }
      return true;
    }
    if (!created) {
      // Best-effort refresh of cached fallback labels if the theme was renamed in place;
      // the edited theme itself is already saved in custom themes storage.
      remapProjectThemeId(savedTheme.id, savedTheme.id, savedTheme.label);
      // Reapply the palette without setTheme, which would clear a mix containing the edited theme.
      const wasActive =
        getThemeDefinition(theme)?.id === savedTheme.id ||
        themeHalves?.light === savedTheme.id ||
        themeHalves?.dark === savedTheme.id ||
        getThemeDefinition(renderedTheme.theme)?.id === savedTheme.id;
      if (wasActive) refreshTheme();
      return true;
    }
    if (!setTheme(savedTheme.id)) {
      showSaveError();
      return false;
    }
    if (pathname !== "/settings/appearance") {
      notifyGlobalThemeMasked({ newGlobalLabel: savedTheme.label });
    }
    return true;
  };

  return (
    <Suspense fallback={null}>
      <ThemeEditorPanel
        editingTheme={editingTheme}
        initialAppearance={session.initialAppearance}
        key={session.id}
        onOpenChange={(open) => {
          if (!open) closeThemeEditor();
        }}
        onSaved={handleSaved}
        open
        restoreTheme={refreshTheme}
        seedName={session.seedName ?? undefined}
        seedTheme={seedTheme}
      />
    </Suspense>
  );
}
