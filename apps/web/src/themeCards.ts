import { STANDARD_THEME_PREVIEW_COLORS as SHARED_STANDARD_THEME_PREVIEW_COLORS } from "@t3tools/shared/themePreview";

import { STOCK_THEME_LABEL } from "./projectThemes";
import {
  findThemeDefinition,
  getThemeColorsForMode,
  getThemeModes,
  type ThemeAppearance,
  type ThemeDefinition,
  type ThemeHalves,
  type ThemePreference,
} from "./themePalette";

const THEME_PREVIEW_ROLES = [
  "sidebar",
  "canvas",
  "surface",
  "accentSurface",
  "accent",
  "messageSurface",
  "messageAction",
] as const;
type ThemePreviewRole = (typeof THEME_PREVIEW_ROLES)[number];

type ThemeCardPreview = {
  mode: ThemeAppearance;
  colors: Readonly<Record<ThemePreviewRole, string>>;
};

export type ThemeCardDefinition = {
  id: string;
  label: string;
  previews: ReadonlyArray<ThemeCardPreview>;
};

export type ThemeMode = ThemeAppearance | "system";
export type ThemeCardPreviewColors = ThemeCardPreview["colors"];

export interface GlobalThemeOwnerPreview {
  readonly mode: ThemeAppearance;
  readonly colors: ThemeCardDefinition["previews"][number]["colors"];
}

export interface GlobalThemeSummary {
  readonly label: string;
  readonly previews: ReadonlyArray<GlobalThemeOwnerPreview>;
}

const STANDARD_THEME_PREVIEW_COLORS: Record<
  ThemeAppearance,
  Readonly<Record<ThemePreviewRole, string>>
> = {
  light: {
    sidebar: "#fafafa",
    surface: "#ffffff",
    accentSurface: "#f4f4f5",
    messageSurface: "#e4e4e7",
    ...SHARED_STANDARD_THEME_PREVIEW_COLORS.light,
  },
  dark: {
    sidebar: "#0f0f10",
    surface: "#121212",
    accentSurface: "#27272a",
    messageSurface: "#27272a",
    ...SHARED_STANDARD_THEME_PREVIEW_COLORS.dark,
  },
};

export const STANDARD_THEME_CARDS: ReadonlyArray<ThemeCardDefinition> = [
  {
    id: "default",
    label: STOCK_THEME_LABEL,
    previews: (["light", "dark"] as const).map((mode) => ({
      mode,
      colors: STANDARD_THEME_PREVIEW_COLORS[mode],
    })),
  },
];

export function previewColorsOf(
  card: ThemeCardDefinition,
  mode: ThemeAppearance,
): ThemeCardPreviewColors | null {
  return card.previews.find((preview) => preview.mode === mode)?.colors ?? null;
}

export function getThemeCardDefinition(theme: ThemeDefinition): ThemeCardDefinition {
  return {
    id: theme.id,
    label: theme.label,
    previews: getThemeModes(theme).map((mode) => {
      const colors = getThemeColorsForMode(theme, mode) ?? theme.colors;
      return {
        mode,
        colors: {
          sidebar: colors.sidebar,
          canvas: colors.canvas,
          surface: colors.surface,
          accentSurface: colors.accentSurface,
          accent: colors.accent,
          messageSurface: colors.messageSurface,
          messageAction: colors.messageAction,
        },
      };
    }),
  };
}

function ownerLabel(
  ownerId: string | null,
  themeDefinitions?: ReadonlyArray<ThemeDefinition>,
): string {
  if (ownerId === null) return STANDARD_THEME_CARDS[0]!.label;
  return findThemeDefinition(ownerId, themeDefinitions)?.label ?? STANDARD_THEME_CARDS[0]!.label;
}

function ownerPreviewForMode(
  ownerId: string | null,
  mode: ThemeAppearance,
  themeDefinitions?: ReadonlyArray<ThemeDefinition>,
): GlobalThemeOwnerPreview | null {
  const stockCard = STANDARD_THEME_CARDS[0]!;
  if (ownerId === null) {
    const preview = stockCard.previews.find((entry) => entry.mode === mode);
    return preview ? { mode, colors: preview.colors } : null;
  }
  const definition = findThemeDefinition(ownerId, themeDefinitions);
  if (!definition) {
    const preview = stockCard.previews.find((entry) => entry.mode === mode);
    return preview ? { mode, colors: preview.colors } : null;
  }
  const card = getThemeCardDefinition(definition);
  const preview = card.previews.find((entry) => entry.mode === mode);
  return preview ? { mode, colors: preview.colors } : null;
}

/** Matches ThemeSettings' lightOwner / darkOwner derivation for Global default summaries. */
export function resolveGlobalThemeSummary(
  globalTheme: ThemePreference,
  globalHalves: ThemeHalves | null,
  themeDefinitions?: ReadonlyArray<ThemeDefinition>,
): GlobalThemeSummary {
  const baseDefinition = findThemeDefinition(globalTheme, themeDefinitions);
  const baseModes = baseDefinition ? getThemeModes(baseDefinition) : (["light", "dark"] as const);
  const resolveOwner = (mode: ThemeAppearance): { hasMode: boolean; id: string | null } => {
    const halfId = globalHalves?.[mode];
    const halfDefinition = halfId ? findThemeDefinition(halfId, themeDefinitions) : null;
    if (halfDefinition && getThemeModes(halfDefinition).includes(mode)) {
      return { hasMode: true, id: halfDefinition.id };
    }
    if (baseDefinition) {
      return baseModes.includes(mode)
        ? { hasMode: true, id: baseDefinition.id }
        : { hasMode: false, id: null };
    }
    return { hasMode: true, id: null };
  };
  const light = resolveOwner("light");
  const dark = resolveOwner("dark");
  const previews: GlobalThemeOwnerPreview[] = [];
  if (light.hasMode) {
    const preview = ownerPreviewForMode(light.id, "light", themeDefinitions);
    if (preview) previews.push(preview);
  }
  if (dark.hasMode) {
    const preview = ownerPreviewForMode(dark.id, "dark", themeDefinitions);
    if (preview) previews.push(preview);
  }
  if (light.hasMode && dark.hasMode) {
    const lightName = ownerLabel(light.id, themeDefinitions);
    const darkName = ownerLabel(dark.id, themeDefinitions);
    return {
      label: light.id === dark.id ? lightName : `${lightName} / ${darkName}`,
      previews,
    };
  }
  if (light.hasMode) return { label: ownerLabel(light.id, themeDefinitions), previews };
  if (dark.hasMode) return { label: ownerLabel(dark.id, themeDefinitions), previews };
  return {
    label: STANDARD_THEME_CARDS[0]!.label,
    previews: STANDARD_THEME_CARDS[0]!.previews,
  };
}
