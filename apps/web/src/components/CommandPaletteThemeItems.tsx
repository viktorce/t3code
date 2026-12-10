import type { ScopedProjectRef } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { MonitorIcon, MoonIcon, PaletteIcon, RotateCcwIcon, SunIcon } from "lucide-react";

import { formatProjectThemeDisplayName, useProjectThemeState } from "../hooks/useProjectThemeState";
import { useRenderedTheme, useTheme } from "../hooks/useTheme";
import { useGlobalThemeSummary, useThemeCards } from "../hooks/useThemeCards";
import {
  applyProjectThemeOverrideWithFeedback,
  notifyGlobalThemeMasked,
  notifyThemeSaveFailure,
  resetProjectThemeOverrideWithUndo,
} from "../projectThemeToasts";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { getThemeDefinition } from "../themePalette";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import { toggleThemeEditorForTheme } from "./settings/themeEditorStore";
import { ThemePreviewSwatchPair } from "./settings/ThemePreviewCircles";

export const THEMES_GROUP = "themes";
export const THEMES_PROJECT_RECOVERY_GROUP = "themes-project-recovery";
export const PROJECT_THEMES_GROUP = "project-themes";
export const APPEARANCE_GROUP = "appearance";

export const APPEARANCE_OPTIONS = [
  { mode: "system", label: msg("System"), icon: MonitorIcon },
  { mode: "light", label: msg("Light"), icon: SunIcon },
  { mode: "dark", label: msg("Dark"), icon: MoonIcon },
] as const;

export function useCommandPaletteThemeItems({
  shownProjectGroup,
  shownProjectRef,
}: {
  readonly shownProjectGroup: SidebarProjectSnapshot | null;
  readonly shownProjectRef: ScopedProjectRef | null;
}) {
  const {
    theme,
    themeHalves,
    resolvedTheme,
    appearanceMode,
    setAppearanceMode,
    setTheme,
    setThemeHalf,
  } = useTheme();
  const renderedTheme = useRenderedTheme();
  const themeCards = useThemeCards();
  const gt = useGT();
  const messages = useMessages();

  const {
    keys: shownProjectThemeKeys,
    override: shownProjectOverride,
    description: shownProjectOverrideDescription,
    visibleOverride: shownProjectVisibleOverride,
  } = useProjectThemeState(
    shownProjectGroup
      ? {
          members: shownProjectGroup.memberProjects,
          fallbackProject: shownProjectGroup,
          preferredProjectRef: shownProjectRef,
        }
      : null,
  );
  const globalThemeSummary = useGlobalThemeSummary();
  const shownProjectDisplayName = shownProjectGroup
    ? formatProjectThemeDisplayName(shownProjectGroup, gt`No project`)
    : null;
  const isGlobalMaskedByProject =
    renderedTheme.appliedOverrideId !== null &&
    shownProjectDisplayName !== null &&
    shownProjectThemeKeys.length > 0 &&
    shownProjectVisibleOverride !== null &&
    shownProjectVisibleOverride.appliesInCurrentAppearance;

  const projectRecoveryGroup: CommandPaletteGroup | null =
    isGlobalMaskedByProject &&
    shownProjectDisplayName &&
    shownProjectThemeKeys.length > 0 &&
    shownProjectVisibleOverride
      ? {
          value: THEMES_PROJECT_RECOVERY_GROUP,
          label: shownProjectDisplayName,
          excludeFromNestedSearch: true,
          items: [
            {
              kind: "action",
              value: "theme:clear-project-override",
              title: gt`Use global theme in ${{ project: shownProjectDisplayName }}`,
              description: gt`Showing ${{ projectTheme: shownProjectVisibleOverride.label }} · Global: ${{ theme: globalThemeSummary.label }}`,
              searchTerms: [
                shownProjectDisplayName,
                "reset",
                "global",
                "project",
                "theme",
                "override",
              ],
              icon: <RotateCcwIcon className={ITEM_ICON_CLASS} />,
              run: async () => {
                resetProjectThemeOverrideWithUndo({
                  projectKeys: shownProjectThemeKeys,
                  projectName: shownProjectDisplayName,
                });
              },
            },
          ],
        }
      : null;

  const changeThemeItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:change-theme",
    searchTerms: ["change theme", "appearance", "colors", "palette"],
    title: gt`Change theme`,
    icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <PaletteIcon className={ADDON_ICON_CLASS} />,
    shortcutCommand: "theme.select",
    groups: [
      ...(projectRecoveryGroup ? [projectRecoveryGroup] : []),
      {
        value: THEMES_GROUP,
        label: gt`Change theme`,
        items: themeCards.map(({ id, label, previews }) => ({
          kind: "action",
          value: id === null ? "theme:standard" : `theme:palette:${id}`,
          title: label,
          description:
            previews.length === 1
              ? previews[0]!.mode === "light"
                ? gt`For light mode`
                : gt`For dark mode`
              : undefined,
          searchTerms: [label, "theme", "appearance"],
          icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
          titleTrailingContent: (
            <span className="flex shrink-0 items-center gap-2">
              {(themeHalves?.[resolvedTheme] ?? getThemeDefinition(theme)?.id ?? null) === id ? (
                <span className="text-xs text-muted-foreground/70">
                  {isGlobalMaskedByProject ? (
                    <T context="marks the global theme while a project override is active">
                      Global
                    </T>
                  ) : (
                    <T context="the theme or mode in use now">Current</T>
                  )}
                </span>
              ) : null}
              <ThemePreviewSwatchPair previews={previews} />
            </span>
          ),
          run: async () => {
            const isSingleMode = previews.length === 1 && id !== null;
            const saved = isSingleMode
              ? setThemeHalf(previews[0]!.mode, id)
              : setTheme(id ?? appearanceMode);
            if (!saved) {
              notifyThemeSaveFailure();
              return;
            }
            notifyGlobalThemeMasked({
              newGlobalLabel: label,
              ...(isSingleMode ? { editedMode: previews[0]!.mode } : {}),
            });
          },
        })),
      },
    ],
  };

  const changeProjectThemeItem: CommandPaletteSubmenuItem | null =
    shownProjectGroup && shownProjectDisplayName && shownProjectThemeKeys.length > 0
      ? {
          kind: "submenu",
          value: "action:change-project-theme",
          searchTerms: [
            "change project theme",
            "project theme",
            "appearance",
            "colors",
            "palette",
            shownProjectDisplayName,
          ],
          title: gt`Change project theme`,
          description: shownProjectDisplayName,
          icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
          addonIcon: <PaletteIcon className={ADDON_ICON_CLASS} />,
          groups: [
            {
              value: PROJECT_THEMES_GROUP,
              label: shownProjectDisplayName,
              items: [
                {
                  kind: "action",
                  value: "project-theme:default",
                  title: gt`Global default`,
                  description:
                    shownProjectOverrideDescription.kind === "inherited"
                      ? globalThemeSummary.label
                      : shownProjectOverrideDescription.kind === "unavailable"
                        ? gt`${{ label: shownProjectOverrideDescription.label }} (unavailable)`
                        : gt`Use global theme (${{ theme: globalThemeSummary.label }})`,
                  searchTerms: [
                    "global default",
                    "default",
                    "inherit",
                    "reset",
                    globalThemeSummary.label,
                    shownProjectDisplayName,
                  ],
                  icon:
                    shownProjectOverride === null ? (
                      <PaletteIcon className={ITEM_ICON_CLASS} />
                    ) : (
                      <RotateCcwIcon className={ITEM_ICON_CLASS} />
                    ),
                  titleTrailingContent: (
                    <span className="flex shrink-0 items-center gap-2">
                      {shownProjectOverride === null ? (
                        <span className="text-xs text-muted-foreground/70">
                          <T context="the theme or mode in use now">Current</T>
                        </span>
                      ) : null}
                      <ThemePreviewSwatchPair previews={globalThemeSummary.previews} />
                    </span>
                  ),
                  run: async () => {
                    if (shownProjectOverride === null) return;
                    resetProjectThemeOverrideWithUndo({
                      projectKeys: shownProjectThemeKeys,
                      projectName: shownProjectDisplayName,
                    });
                  },
                },
              ],
            },
            {
              value: "project-themes-list",
              label: gt`Themes`,
              items: themeCards.map(({ id, label, previews }) => {
                const isSelected =
                  id === null
                    ? shownProjectOverrideDescription.kind === "stock"
                    : shownProjectOverrideDescription.kind === "theme" &&
                      shownProjectOverrideDescription.themeId === id;
                return {
                  kind: "action",
                  value: id === null ? "project-theme:standard" : `project-theme:palette:${id}`,
                  title: label,
                  description:
                    previews.length === 1
                      ? previews[0]!.mode === "light"
                        ? gt`For light mode`
                        : gt`For dark mode`
                      : undefined,
                  searchTerms: [label, "project theme", "theme", "appearance"],
                  icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
                  titleTrailingContent: (
                    <span className="flex shrink-0 items-center gap-2">
                      {isSelected ? (
                        <span className="text-xs text-muted-foreground/70">
                          {shownProjectOverrideDescription.appliesInCurrentAppearance ? (
                            <T context="the theme or mode in use now">Current</T>
                          ) : (
                            <T context="marks a project theme saved for the opposite light/dark appearance">
                              Saved
                            </T>
                          )}
                        </span>
                      ) : null}
                      <ThemePreviewSwatchPair previews={previews} />
                    </span>
                  ),
                  run: async () => {
                    applyProjectThemeOverrideWithFeedback({
                      projectKeys: shownProjectThemeKeys,
                      projectName: shownProjectDisplayName,
                      themeId: id ?? "system",
                      themeLabel: label,
                      modes: previews.map((preview) => preview.mode),
                      resolvedAppearance: resolvedTheme,
                    });
                  },
                };
              }),
            },
          ],
        }
      : null;

  const changeAppearanceItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:change-appearance",
    searchTerms: ["change appearance", "light", "dark", "system", "mode", "toggle"],
    title: gt`Change appearance`,
    icon: <MonitorIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <MonitorIcon className={ADDON_ICON_CLASS} />,
    shortcutCommand: "appearance.cycle",
    groups: [
      {
        value: APPEARANCE_GROUP,
        label: gt`Change appearance`,
        items: APPEARANCE_OPTIONS.map(({ mode, label, icon: Icon }) => ({
          kind: "action",
          value: `appearance:${mode}`,
          title: messages(label),
          searchTerms: [messages(label), label, "appearance", "mode"],
          icon: <Icon className={ITEM_ICON_CLASS} />,
          titleTrailingContent:
            appearanceMode === mode ? (
              <span className="text-xs text-muted-foreground/70">
                <T context="the theme or mode in use now">Current</T>
              </span>
            ) : undefined,
          run: async () => {
            if (!setAppearanceMode(mode)) notifyThemeSaveFailure();
          },
        })),
      },
    ],
  };

  const themeEditorItem: CommandPaletteActionItem = {
    kind: "action",
    value: "action:theme-editor",
    searchTerms: ["theme", "appearance", "colors", "palette", "customize"],
    title: gt`Toggle theme editor`,
    icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "themeEditor.toggle",
    run: async () => {
      toggleThemeEditorForTheme({
        theme,
        themeHalves,
        initialAppearance: resolvedTheme,
      });
    },
  };

  return { changeThemeItem, changeProjectThemeItem, changeAppearanceItem, themeEditorItem };
}
