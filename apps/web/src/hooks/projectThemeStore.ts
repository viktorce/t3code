import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import { useSyncExternalStore } from "react";

import {
  matchedProjectThemeStorageKey,
  normalizeProjectThemeBootPath,
  parseBootRouteProjectKeyMap,
  parseProjectThemeMap,
  PROJECT_THEME_ROUTES_STORAGE_KEY,
  PROJECT_THEMES_STORAGE_KEY,
  pruneProjectThemeMap,
  readBootRoutePath,
  readProjectThemeFromMap,
  remapProjectThemeMapId,
  withBootRouteProjectKey,
  withProjectThemeEntries,
  withoutProjectThemeOverride,
  withProjectThemeOverride,
  type ProjectThemeEntry,
  type ProjectThemeMap,
} from "../projectThemes";

export interface ActiveProjectThemeContext {
  readonly keys: ReadonlyArray<string>;
  readonly name: string | null;
  readonly provisional: boolean;
}

const EMPTY_PROJECT_THEMES: ProjectThemeMap = {};

// `activeProjectContext.provisional` keeps the painted theme steady while cold boot or thread
// navigation resolves the next project, without letting toasts target the previous project.
let projectThemesCache: ProjectThemeMap | null = null;
let activeProjectContext: ActiveProjectThemeContext | null = null;
let projectThemesListeners: Array<() => void> = [];
let repaintListeners: Array<() => void> = [];
let hasStorageListener = false;

function notifyProjectThemesListeners(): void {
  for (const listener of projectThemesListeners) listener();
}

function notifyRepaintListeners(): void {
  for (const listener of repaintListeners) listener();
}

function ensureStorageListener(): void {
  if (typeof window === "undefined" || hasStorageListener) return;
  window.addEventListener("storage", (event) => {
    handleProjectThemesStorageEvent(event.key);
  });
  hasStorageListener = true;
}

export function subscribeProjectThemeRepaint(listener: () => void): () => void {
  repaintListeners.push(listener);
  ensureStorageListener();
  return () => {
    repaintListeners = repaintListeners.filter((entry) => entry !== listener);
  };
}

function readStoredProjectThemes(): ProjectThemeMap {
  if (typeof window === "undefined") return EMPTY_PROJECT_THEMES;
  if (projectThemesCache !== null) return projectThemesCache;
  try {
    projectThemesCache = parseProjectThemeMap(
      window.localStorage.getItem(PROJECT_THEMES_STORAGE_KEY),
    );
  } catch {
    projectThemesCache = EMPTY_PROJECT_THEMES;
  }
  return projectThemesCache;
}

function getProjectThemesServerSnapshot(): ProjectThemeMap {
  return EMPTY_PROJECT_THEMES;
}

function currentBootRoutePath(): string {
  if (typeof window === "undefined" || !window.location) return "/";
  return readBootRoutePath(window.location);
}

function readBootProjectKey(bootRoutePath: string): string | null {
  if (typeof window === "undefined") return null;
  const normalized = normalizeProjectThemeBootPath(bootRoutePath);
  if (normalized === null) return null;
  try {
    const routeKeys = parseBootRouteProjectKeyMap(
      window.localStorage.getItem(PROJECT_THEME_ROUTES_STORAGE_KEY),
    );
    return Object.hasOwn(routeKeys, normalized) ? (routeKeys[normalized] ?? null) : null;
  } catch {
    return null;
  }
}

function writeStorageKey(storage: Storage | undefined, key: string, value: string | null): void {
  if (!storage) return;
  try {
    if (value === null) {
      if (storage.getItem(key) !== null) storage.removeItem(key);
      return;
    }
    if (storage.getItem(key) !== value) storage.setItem(key, value);
  } catch {}
}

function writeBootRouteProjectHint(routePath: string, key: string | null): void {
  if (typeof window === "undefined") return;
  try {
    const current = parseBootRouteProjectKeyMap(
      window.localStorage.getItem(PROJECT_THEME_ROUTES_STORAGE_KEY),
    );
    const next = withBootRouteProjectKey(current, routePath, key);
    if (next === null) return;
    writeStorageKey(
      window.localStorage,
      PROJECT_THEME_ROUTES_STORAGE_KEY,
      Object.keys(next).length === 0 ? null : JSON.stringify(next),
    );
  } catch {}
}

/** Records the cold-boot launch hint for `/` so desktop/new-tab launches match `IndexDraftLanding`. */
export function setLaunchProjectThemeHint(key: string | null): void {
  writeBootRouteProjectHint("/", key);
}

function writeStoredProjectThemes(next: ProjectThemeMap): boolean {
  if (typeof window === "undefined") return false;
  try {
    const keys = Object.keys(next);
    if (keys.length === 0) {
      window.localStorage.removeItem(PROJECT_THEMES_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PROJECT_THEMES_STORAGE_KEY, JSON.stringify(next));
    }
    projectThemesCache = next;
    return true;
  } catch (cause) {
    console.error("Failed to write project theme overrides.", {
      storageKey: PROJECT_THEMES_STORAGE_KEY,
      ...safeErrorLogAttributes(cause),
    });
    return false;
  }
}

function syncActiveRouteBootHint(map: ProjectThemeMap, routePath?: string): void {
  if (!activeProjectContext || activeProjectContext.provisional) return;
  const route = routePath ?? currentBootRoutePath();
  if (Object.keys(map).length === 0) {
    writeBootRouteProjectHint(route, null);
    return;
  }
  // Record the matched override key, or fall back to the project's primary key so a thread visited
  // before an override is set still boots straight into the override on its first reload.
  writeBootRouteProjectHint(
    route,
    matchedProjectThemeStorageKey(map, activeProjectContext.keys) ??
      activeProjectContext.keys[0] ??
      null,
  );
}

function commitProjectThemeMap(next: ProjectThemeMap): boolean {
  if (!writeStoredProjectThemes(next)) return false;
  if (Object.keys(next).length === 0 && typeof window !== "undefined") {
    writeStorageKey(window.localStorage, PROJECT_THEME_ROUTES_STORAGE_KEY, null);
  }
  syncActiveRouteBootHint(next);
  notifyRepaintListeners();
  notifyProjectThemesListeners();
  return true;
}

export function seedBootProjectThemeContext(): void {
  if (typeof window === "undefined") return;
  const bootProjectKey = readBootProjectKey(currentBootRoutePath());
  if (bootProjectKey) {
    activeProjectContext = {
      keys: [bootProjectKey],
      name: null,
      provisional: true,
    };
  }
}

export function getActiveProjectOverrideEntry(): ProjectThemeEntry | null {
  if (!activeProjectContext) return null;
  return readProjectThemeFromMap(readStoredProjectThemes(), activeProjectContext.keys);
}

export function handleProjectThemesStorageEvent(key: string | null): boolean {
  if (key === PROJECT_THEMES_STORAGE_KEY) {
    projectThemesCache = null;
    syncActiveRouteBootHint(readStoredProjectThemes());
    notifyRepaintListeners();
    notifyProjectThemesListeners();
    return true;
  }
  if (key === null) {
    projectThemesCache = null;
    notifyRepaintListeners();
    notifyProjectThemesListeners();
  }
  return false;
}

function subscribeProjectThemes(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  projectThemesListeners.push(listener);
  ensureStorageListener();
  return () => {
    projectThemesListeners = projectThemesListeners.filter((l) => l !== listener);
  };
}

export function readProjectThemes(): ProjectThemeMap {
  return readStoredProjectThemes();
}

export function useProjectThemes(): ProjectThemeMap {
  return useSyncExternalStore(
    subscribeProjectThemes,
    readStoredProjectThemes,
    getProjectThemesServerSnapshot,
  );
}

export function useProjectThemeOverride(
  projectKeys: ReadonlyArray<string> | null | undefined,
): ProjectThemeEntry | null {
  const map = useProjectThemes();
  return readProjectThemeFromMap(map, projectKeys);
}

export function getActiveProjectThemeContext(): ActiveProjectThemeContext | null {
  return activeProjectContext;
}

function sameStringArray(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function markActiveProjectThemeContextProvisional(): void {
  if (!activeProjectContext || activeProjectContext.provisional) return;
  activeProjectContext = { ...activeProjectContext, provisional: true };
}

export function setActiveProjectThemeContext(
  next: ActiveProjectThemeContext | null,
  routePath?: string,
  options?: { readonly preserveBootHint?: boolean },
): void {
  const unchanged =
    activeProjectContext === next ||
    (activeProjectContext !== null &&
      next !== null &&
      sameStringArray(activeProjectContext.keys, next.keys) &&
      activeProjectContext.name === next.name &&
      activeProjectContext.provisional === next.provisional);
  if (unchanged) {
    // Same-project thread navigation or closing Settings changes the route path without changing
    // the project keys; keep the route boot hint synced to the current thread URL.
    if (activeProjectContext !== null && !activeProjectContext.provisional) {
      syncActiveRouteBootHint(readStoredProjectThemes(), routePath);
    }
    return;
  }
  activeProjectContext = next;
  if (next === null) {
    if (!options?.preserveBootHint) {
      writeBootRouteProjectHint(routePath ?? currentBootRoutePath(), null);
    }
  } else if (!next.provisional) {
    syncActiveRouteBootHint(readStoredProjectThemes(), routePath);
  }
  notifyRepaintListeners();
}

export function setProjectThemeOverride(
  projectKeys: ReadonlyArray<string>,
  entry: ProjectThemeEntry,
): boolean {
  return commitProjectThemeMap(
    withProjectThemeOverride(readStoredProjectThemes(), projectKeys, entry),
  );
}

export function restoreProjectThemeEntries(
  entries: ReadonlyArray<readonly [string, ProjectThemeEntry]>,
): boolean {
  const next = withProjectThemeEntries(readStoredProjectThemes(), entries);
  return next === null ? true : commitProjectThemeMap(next);
}

export function clearProjectThemeOverride(projectKeys: ReadonlyArray<string>): boolean {
  const next = withoutProjectThemeOverride(readStoredProjectThemes(), projectKeys);
  return next === null ? true : commitProjectThemeMap(next);
}

/**
 * Clears a deleted checkout's override key. If sibling checkouts remain in the same group and none
 * of them hold their own entry yet, carries the deleted checkout's override onto those siblings so
 * removing the group's original checkout does not silently drop the group's theme.
 */
export function clearRemovedProjectThemeKey(
  removedKey: string,
  survivingSiblingKeys: ReadonlyArray<string> = [],
): boolean {
  if (!removedKey) return true;
  const current = readStoredProjectThemes();
  const removedEntry = Object.hasOwn(current, removedKey) ? current[removedKey] : undefined;
  if (!removedEntry) return true;
  const siblings = survivingSiblingKeys.filter((key) => key.length > 0 && key !== removedKey);
  const siblingHasOverride = siblings.some((key) => Object.hasOwn(current, key));
  let next: ProjectThemeMap = current;
  if (siblings.length > 0 && !siblingHasOverride) {
    next = withProjectThemeOverride(next, siblings, removedEntry);
  }
  const cleaned = withoutProjectThemeOverride(next, [removedKey]);
  return cleaned === null ? true : commitProjectThemeMap(cleaned);
}

export function replaceProjectThemeMap(next: ProjectThemeMap): boolean {
  return commitProjectThemeMap(next);
}

export function clearAllProjectThemes(): boolean {
  return replaceProjectThemeMap({});
}

export function pruneProjectThemes(removedIds: ReadonlySet<string>): boolean {
  const next = pruneProjectThemeMap(readStoredProjectThemes(), removedIds);
  return next === null ? true : commitProjectThemeMap(next);
}

export function remapProjectThemeId(fromId: string, toId: string, toLabel?: string): boolean {
  const next = remapProjectThemeMapId(readStoredProjectThemes(), fromId, toId, toLabel);
  return next === null ? true : commitProjectThemeMap(next);
}
