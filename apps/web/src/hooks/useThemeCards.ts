import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";

import {
  getThemeCardDefinition,
  resolveGlobalThemeSummary,
  STANDARD_THEME_CARDS,
  type GlobalThemeSummary,
} from "../themeCards";
import { useCustomThemes } from "./useCustomThemes";
import { useEnvironmentThemeDefinitions } from "./useEnvironmentTheme";
import { useTheme } from "./useTheme";

// Reads its own source hooks so the React Compiler caches the cards on them. Taking the
// sources as arguments would leave it hook-free, and the compiler would cache nothing.
export function useThemeCards() {
  const customThemes = useCustomThemes();
  const environmentThemes = useEnvironmentThemeDefinitions();
  const seen = new Set<string>();
  return [
    ...STANDARD_THEME_CARDS.map((card) => ({ ...card, id: null })),
    ...[...BUILT_IN_THEMES, ...customThemes, ...environmentThemes]
      .filter((definition) => {
        if (seen.has(definition.id)) return false;
        seen.add(definition.id);
        return true;
      })
      .map(getThemeCardDefinition),
  ];
}

/** Reactive summary of the global theme (or mix) that updates when custom or published themes change. */
export function useGlobalThemeSummary(): GlobalThemeSummary {
  const { theme, themeHalves } = useTheme();
  const customThemes = useCustomThemes();
  const environmentThemes = useEnvironmentThemeDefinitions();
  return resolveGlobalThemeSummary(theme, themeHalves, [...customThemes, ...environmentThemes]);
}
