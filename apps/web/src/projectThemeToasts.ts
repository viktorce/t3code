import { msg } from "gt-react";

import { stackedThreadToast, toastManager } from "./components/ui/toast";
import {
  clearProjectThemeOverride,
  getActiveProjectThemeContext,
  readProjectThemes,
  restoreProjectThemeEntries,
  setProjectThemeOverride,
} from "./hooks/projectThemeStore";
import { getRenderedThemeSnapshot, getThemeSnapshot } from "./hooks/useTheme";
import { m } from "./i18n/messages";
import {
  canonicalGlobalThemeId,
  describeProjectThemeOverride,
  type ProjectThemeEntry,
} from "./projectThemes";
import type { ThemeAppearance, ThemePreference } from "./themePalette";

export function notifyThemeSaveFailure(): void {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Couldn't save theme selection")),
      description: m(msg("Try again.")),
    }),
  );
}

function notifyProjectThemeSingleMode(
  projectName: string,
  themeLabel: string,
  targetMode: ThemeAppearance,
): void {
  toastManager.add(
    stackedThreadToast({
      type: "info",
      title: m(msg`${{ project: projectName }} set to ${{ theme: themeLabel }}`),
      description:
        targetMode === "dark"
          ? m(msg("Applies when T3 Code is in dark mode."))
          : m(msg("Applies when T3 Code is in light mode.")),
    }),
  );
}

function captureProjectThemeEntries(
  projectKeys: ReadonlyArray<string>,
): ReadonlyArray<readonly [string, ProjectThemeEntry]> {
  const map = readProjectThemes();
  const captured: Array<readonly [string, ProjectThemeEntry]> = [];
  for (const key of projectKeys) {
    if (key && Object.hasOwn(map, key) && map[key]) {
      captured.push([key, map[key]!]);
    }
  }
  return captured;
}

/**
 * Saves a project theme override and surfaces save failures or opposite-appearance single-mode
 * guidance, shared by Settings -> Projects and Command Palette.
 */
export function applyProjectThemeOverrideWithFeedback(input: {
  readonly projectKeys: ReadonlyArray<string>;
  readonly projectName: string;
  readonly themeId: ThemePreference;
  readonly themeLabel: string;
  readonly modes: ReadonlyArray<ThemeAppearance>;
  readonly resolvedAppearance: ThemeAppearance;
}): boolean {
  const saved = setProjectThemeOverride(input.projectKeys, {
    themeId: input.themeId,
    label: input.themeLabel,
  });
  if (!saved) {
    notifyThemeSaveFailure();
    return false;
  }
  if (input.modes.length === 1 && input.modes[0] !== input.resolvedAppearance) {
    notifyProjectThemeSingleMode(input.projectName, input.themeLabel, input.modes[0]!);
  }
  return true;
}

/**
 * Resets a project's theme override to the global default and shows a key-scoped Undo toast
 * that restores only this project's previous entries without touching unrelated projects.
 */
export function resetProjectThemeOverrideWithUndo(input: {
  readonly projectKeys: ReadonlyArray<string>;
  readonly projectName: string;
}): boolean {
  const { projectKeys, projectName } = input;
  const previousEntries = captureProjectThemeEntries(projectKeys);
  const firstPrevious = previousEntries[0]?.[1] ?? null;
  const previousDescription = firstPrevious
    ? describeProjectThemeOverride(firstPrevious, getThemeSnapshot().resolvedTheme)
    : null;
  const previousLabel =
    previousDescription &&
    (previousDescription.kind === "stock" ||
      previousDescription.kind === "theme" ||
      previousDescription.kind === "unavailable")
      ? previousDescription.label
      : null;

  if (!clearProjectThemeOverride(projectKeys)) {
    notifyThemeSaveFailure();
    return false;
  }
  const toastId = toastManager.add(
    stackedThreadToast({
      type: "info",
      title: m(msg`${{ project: projectName }} reset to global theme`),
      ...(previousLabel ? { description: m(msg`Was ${{ theme: previousLabel }}.`) } : {}),
      ...(previousEntries.length > 0
        ? {
            actionProps: {
              children: m(msg("Undo")),
              onClick: () => {
                toastManager.close(toastId);
                // Only restore keys that remain unset so a newer override is not silently overwritten.
                const current = readProjectThemes();
                const stillAbsent = previousEntries.filter(([key]) => !Object.hasOwn(current, key));
                if (stillAbsent.length > 0 && !restoreProjectThemeEntries(stillAbsent)) {
                  notifyThemeSaveFailure();
                }
              },
            },
          }
        : {}),
    }),
  );
  return true;
}

/** Shown when changing the global theme while an active project override masks it. */
export function notifyGlobalThemeMasked(options: {
  readonly id?: string;
  readonly newGlobalLabel: string;
  readonly editedMode?: ThemeAppearance;
}): boolean {
  const context = getActiveProjectThemeContext();
  if (context === null || context.provisional) return false;
  const globalSnapshot = getThemeSnapshot();
  if (options.editedMode && options.editedMode !== globalSnapshot.resolvedTheme) {
    return false;
  }
  const rendered = getRenderedThemeSnapshot();
  if (rendered.appliedOverrideId === null) return false;

  const canonicalGlobal = canonicalGlobalThemeId(
    globalSnapshot.theme,
    globalSnapshot.themeHalves,
    globalSnapshot.resolvedTheme,
  );
  if (canonicalGlobal === rendered.appliedOverrideId) return false;

  const overrideDescription = describeProjectThemeOverride(
    { themeId: rendered.appliedOverrideId },
    globalSnapshot.resolvedTheme,
  );
  const overrideLabel =
    overrideDescription.kind === "stock" || overrideDescription.kind === "theme"
      ? overrideDescription.label
      : rendered.appliedOverrideId;

  const projectKeys = context.keys;
  const projectName = context.name;
  const toastId = toastManager.add({
    id: options.id ?? "global-theme-masked",
    ...stackedThreadToast({
      type: "info",
      title: m(msg`Global theme set to ${{ theme: options.newGlobalLabel }}`),
      description: projectName
        ? m(msg`${{ project: projectName }} still uses ${{ theme: overrideLabel }}.`)
        : m(msg`This project still uses ${{ theme: overrideLabel }}.`),
      actionProps: {
        children: projectName
          ? m(msg`Use global theme in ${{ project: projectName }}`)
          : m(msg("Use global theme")),
        onClick: () => {
          toastManager.close(toastId);
          if (projectName) {
            resetProjectThemeOverrideWithUndo({ projectKeys, projectName });
          } else if (!clearProjectThemeOverride(projectKeys)) {
            notifyThemeSaveFailure();
          }
        },
      },
    }),
  });
  return true;
}
