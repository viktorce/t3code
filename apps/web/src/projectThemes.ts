import {
  canonicalThemePreference,
  findThemeDefinition,
  getThemeDefinition,
  getThemeModes,
  resolveThemeHalf,
  type ThemeAppearance,
  type ThemeDefinition,
  type ThemeHalves,
  type ThemePreference,
} from "./themePalette";

export const PROJECT_THEMES_STORAGE_KEY = "t3code:project-themes:v1";
export const PROJECT_THEME_ROUTES_STORAGE_KEY = "t3code:project-theme-routes:v1";
const MAX_THREAD_PROJECT_KEY_ENTRIES = 64;
export const STOCK_THEME_LABEL = "T3 Code";

export interface ProjectThemeEntry {
  readonly themeId: ThemePreference;
  readonly label?: string;
}

export type ProjectThemeMap = Readonly<Record<string, ProjectThemeEntry>>;

export type ProjectThemeDescription =
  | { readonly kind: "inherited"; readonly appliesInCurrentAppearance: false }
  | {
      readonly kind: "stock";
      readonly themeId: "system";
      readonly label: string;
      readonly appliesInCurrentAppearance: true;
    }
  | {
      readonly kind: "theme";
      readonly themeId: string;
      readonly definition: ThemeDefinition;
      readonly label: string;
      readonly modes: ReadonlyArray<ThemeAppearance>;
      readonly appliesInCurrentAppearance: boolean;
    }
  | {
      readonly kind: "unavailable";
      readonly themeId: string;
      readonly label: string;
      readonly appliesInCurrentAppearance: false;
    };

export interface EffectiveThemeResolution {
  readonly renderedTheme: ThemePreference;
  readonly renderedHalves: ThemeHalves | null;
  readonly appliedOverrideId: ThemePreference | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Resolves the router pathname during cold boot across both browser history (web) and
 * hash history (desktop Electron, where `window.location.pathname` is always `/`).
 */
export function readBootRoutePath(locationLike: {
  readonly pathname: string;
  readonly hash: string;
}): string {
  if (locationLike.hash.startsWith("#/")) {
    return locationLike.hash.slice(1).split("?")[0]?.split("#")[0] ?? "/";
  }
  return locationLike.pathname || "/";
}

// Kept in sync with the inline boot script in apps/web/index.html (verified by themeBoot.test.ts).
// Ephemeral `/draft/$draftId` routes are excluded so new-thread clicks do not evict real thread hints.
const NON_THREAD_ROUTE_PREFIXES = new Set([
  "draft",
  "settings",
  "projects",
  "issues",
  "pull-requests",
  "workflows",
  "linked",
  "usage",
  "new",
  "pair",
  "connect",
  "connect-agent",
  "approve-agent",
  "guest",
  "welcome",
]);

/**
 * Normalizes routes that render a project thread (or `/` landing) into a canonical boot-hint key.
 * `/threads/$env/$thread` normalizes to `/$env/$thread` so deep links reuse the canonical thread hint.
 * Utility, settings, onboarding, and pairing routes return `null` (they always boot in the global theme).
 */
export function normalizeProjectThemeBootPath(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return "/";
  const first = segments[0]!;
  if (segments.length === 2) {
    return !NON_THREAD_ROUTE_PREFIXES.has(first) ? `/${first}/${segments[1]!}` : null;
  }
  if (segments.length === 3 && first === "threads") {
    return `/${segments[1]!}/${segments[2]!}`;
  }
  return null;
}

export function isProjectThemeBootPath(pathname: string): boolean {
  return normalizeProjectThemeBootPath(pathname) !== null;
}

export function parseBootRouteProjectKeyMap(raw: string | null): Readonly<Record<string, string>> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const entries: Record<string, string> = {};
    for (const [path, key] of Object.entries(parsed)) {
      if (path.length > 0 && typeof key === "string" && key.length > 0) {
        entries[path] = key;
      }
    }
    return entries;
  } catch {
    return {};
  }
}

/**
 * Updates the unified `{ routePath -> projectThemeKey }` boot-hint map.
 * Keeps `"/"` pinned (never evicted) while capping thread route entries at `maxThreadEntries`.
 */
export function withBootRouteProjectKey(
  current: Readonly<Record<string, string>>,
  rawPath: string,
  key: string | null,
  maxThreadEntries = MAX_THREAD_PROJECT_KEY_ENTRIES,
): Readonly<Record<string, string>> | null {
  const path = normalizeProjectThemeBootPath(rawPath);
  if (path === null) return null;
  if (key === null) {
    if (!Object.hasOwn(current, path)) return null;
    const next: Record<string, string> = { ...current };
    delete next[path];
    return next;
  }
  const existingKeys = Object.keys(current);
  if (current[path] === key && (path === "/" || existingKeys[existingKeys.length - 1] === path)) {
    return null;
  }
  const next: Record<string, string> = {};
  for (const existingPath of existingKeys) {
    if (existingPath !== path) {
      next[existingPath] = current[existingPath]!;
    }
  }
  next[path] = key;
  const threadPaths = Object.keys(next).filter((entryPath) => entryPath !== "/");
  const overflow = threadPaths.length - maxThreadEntries;
  if (overflow > 0) {
    for (const stalePath of threadPaths.slice(0, overflow)) {
      delete next[stalePath];
    }
  }
  return next;
}

function normalizeStoredThemeId(raw: string): ThemePreference | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed === "system") return "system";
  return canonicalThemePreference(trimmed);
}

export function parseProjectThemeMap(raw: string | null): ProjectThemeMap {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const entries: Record<string, ProjectThemeEntry> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (key.length === 0 || !isRecord(value) || typeof value.themeId !== "string") continue;
      const themeId = normalizeStoredThemeId(value.themeId);
      if (themeId === null) continue;
      const label =
        typeof value.label === "string" && value.label.trim().length > 0
          ? value.label.trim()
          : undefined;
      entries[key] = label ? { themeId, label } : { themeId };
    }
    return entries;
  } catch {
    return {};
  }
}

export function readProjectThemeFromMap(
  map: ProjectThemeMap,
  projectKeys: ReadonlyArray<string> | null | undefined,
): ProjectThemeEntry | null {
  if (!projectKeys) return null;
  for (const key of projectKeys) {
    if (key && Object.hasOwn(map, key)) {
      return map[key] ?? null;
    }
  }
  return null;
}

export function matchedProjectThemeStorageKey(
  map: ProjectThemeMap,
  projectKeys: ReadonlyArray<string>,
): string | null {
  for (const key of projectKeys) {
    if (key && Object.hasOwn(map, key)) {
      return key;
    }
  }
  return null;
}

/** Sets an override on every storage key in `projectKeys`. */
export function withProjectThemeOverride(
  current: ProjectThemeMap,
  projectKeys: ReadonlyArray<string>,
  entry: ProjectThemeEntry,
): ProjectThemeMap {
  const next: Record<string, ProjectThemeEntry> = { ...current };
  for (const key of projectKeys) {
    if (key) next[key] = entry;
  }
  return next;
}

/** Restores exact per-key override entries (used for Undo). */
export function withProjectThemeEntries(
  current: ProjectThemeMap,
  entries: ReadonlyArray<readonly [string, ProjectThemeEntry]>,
): ProjectThemeMap | null {
  if (entries.length === 0) return null;
  const next: Record<string, ProjectThemeEntry> = { ...current };
  for (const [key, entry] of entries) {
    if (key) next[key] = entry;
  }
  return next;
}

/** Clears overrides for every storage key in `projectKeys`. Returns `null` when unchanged. */
export function withoutProjectThemeOverride(
  current: ProjectThemeMap,
  projectKeys: ReadonlyArray<string>,
): ProjectThemeMap | null {
  const next: Record<string, ProjectThemeEntry> = { ...current };
  let changed = false;
  for (const key of projectKeys) {
    if (key && Object.hasOwn(next, key)) {
      delete next[key];
      changed = true;
    }
  }
  return changed ? next : null;
}

export function pruneProjectThemeMap(
  current: ProjectThemeMap,
  removedIds: ReadonlySet<string>,
): ProjectThemeMap | null {
  if (removedIds.size === 0) return null;
  let changed = false;
  const next: Record<string, ProjectThemeEntry> = {};
  for (const [key, entry] of Object.entries(current)) {
    if (removedIds.has(entry.themeId)) {
      changed = true;
      continue;
    }
    next[key] = entry;
  }
  return changed ? next : null;
}

/**
 * Counts how many active project groups will switch back to the global theme
 * when `unresolvableRemovedIds` are removed.
 */
export function countAffectedProjectsForThemeRemoval(input: {
  readonly projectThemes: ProjectThemeMap;
  readonly groups: ReadonlyArray<{
    readonly memberKeys: ReadonlyArray<string>;
  }>;
  readonly unresolvableRemovedIds: ReadonlySet<string>;
}): number {
  const { projectThemes, groups, unresolvableRemovedIds } = input;
  if (unresolvableRemovedIds.size === 0) return 0;
  const countedStorageKeys = new Set<string>();
  let count = 0;

  for (const group of groups) {
    const affectedKeys: string[] = [];
    let hasSurvivingOverride = false;
    for (const memberKey of group.memberKeys) {
      if (!Object.hasOwn(projectThemes, memberKey)) continue;
      const entry = projectThemes[memberKey];
      if (!entry) continue;
      if (unresolvableRemovedIds.has(entry.themeId)) {
        affectedKeys.push(memberKey);
      } else {
        hasSurvivingOverride = true;
      }
    }
    if (hasSurvivingOverride) continue;
    const uncountedKey = affectedKeys.find((memberKey) => !countedStorageKeys.has(memberKey));
    if (uncountedKey !== undefined) {
      for (const memberKey of affectedKeys) countedStorageKeys.add(memberKey);
      count += 1;
    }
  }

  return count;
}

export function remapProjectThemeMapId(
  current: ProjectThemeMap,
  fromId: string,
  toId: string,
  toLabel?: string,
): ProjectThemeMap | null {
  let changed = false;
  const next: Record<string, ProjectThemeEntry> = {};
  for (const [key, entry] of Object.entries(current)) {
    if (entry.themeId === fromId) {
      const nextEntry = toLabel ? { themeId: toId, label: toLabel } : { themeId: toId };
      if (entry.themeId !== nextEntry.themeId || entry.label !== nextEntry.label) {
        changed = true;
      }
      next[key] = nextEntry;
    } else {
      next[key] = entry;
    }
  }
  return changed ? next : null;
}

export function canonicalGlobalThemeId(
  theme: ThemePreference,
  halves: ThemeHalves | null,
  resolvedAppearance: ThemeAppearance,
): ThemePreference {
  const active = resolveThemeHalf(theme, halves, resolvedAppearance);
  if (active === "light" || active === "dark" || active === "system") return "system";
  return getThemeDefinition(active)?.id ?? "system";
}

export function resolveEffectiveThemeState(input: {
  readonly globalTheme: ThemePreference;
  readonly globalHalves: ThemeHalves | null;
  readonly globalResolvedAppearance: ThemeAppearance;
  readonly overrideThemeId: ThemePreference | null;
  readonly themeDefinitions?: ReadonlyArray<ThemeDefinition>;
}): EffectiveThemeResolution {
  const { globalTheme, globalHalves, globalResolvedAppearance, overrideThemeId, themeDefinitions } =
    input;
  if (overrideThemeId === null) {
    return {
      renderedTheme: globalTheme,
      renderedHalves: globalHalves,
      appliedOverrideId: null,
    };
  }
  if (overrideThemeId === "system") {
    return {
      renderedTheme: "system",
      renderedHalves: null,
      appliedOverrideId: "system",
    };
  }
  const definition = findThemeDefinition(overrideThemeId, themeDefinitions);
  if (definition === null) {
    return {
      renderedTheme: globalTheme,
      renderedHalves: globalHalves,
      appliedOverrideId: null,
    };
  }
  const modes = getThemeModes(definition);
  if (!modes.includes(globalResolvedAppearance)) {
    return {
      renderedTheme: globalTheme,
      renderedHalves: globalHalves,
      appliedOverrideId: null,
    };
  }
  return {
    renderedTheme: definition.id,
    renderedHalves: null,
    appliedOverrideId: definition.id,
  };
}

export function describeProjectThemeOverride(
  entry: ProjectThemeEntry | null,
  globalResolvedAppearance: ThemeAppearance,
  themeDefinitions?: ReadonlyArray<ThemeDefinition>,
): ProjectThemeDescription {
  if (entry === null) {
    return { kind: "inherited", appliesInCurrentAppearance: false };
  }
  if (entry.themeId === "system") {
    return {
      kind: "stock",
      themeId: "system",
      label: STOCK_THEME_LABEL,
      appliesInCurrentAppearance: true,
    };
  }
  const definition = findThemeDefinition(entry.themeId, themeDefinitions);
  if (definition === null) {
    return {
      kind: "unavailable",
      themeId: entry.themeId,
      label: entry.label ?? entry.themeId,
      appliesInCurrentAppearance: false,
    };
  }
  const modes = getThemeModes(definition);
  return {
    kind: "theme",
    themeId: definition.id,
    definition,
    label: definition.label,
    modes,
    appliesInCurrentAppearance: modes.includes(globalResolvedAppearance),
  };
}
