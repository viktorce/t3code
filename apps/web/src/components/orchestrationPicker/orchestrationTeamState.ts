import { useSyncExternalStore } from "react";

import {
  DEFAULT_FAVORITES,
  PRESET_ROLES,
  type RoleEffort,
  type TeamPreset,
  type TeamRole,
} from "./orchestrationTeamMock";

const SLUGS = ["dropdown", "squares-below", "squares-inside", "matrix"] as const;
type OrchestrationTeamSlug = (typeof SLUGS)[number];
export type FavoritesLayout = Exclude<OrchestrationTeamSlug, "dropdown">;
type PickStyle = "list" | "favorites";

const QUERY_PARAM = "orchestrationTeam";
const STORAGE_KEY = "t3code:dev:orchestration-team";

function isSlug(value: string | null): value is OrchestrationTeamSlug {
  return SLUGS.some((slug) => slug === value);
}

// Session storage keeps the flag on routes that drop unknown search params.
function readActiveSlug(): OrchestrationTeamSlug | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const requested = new URLSearchParams(window.location.search).get(QUERY_PARAM);
  try {
    if (requested === "off") sessionStorage.removeItem(STORAGE_KEY);
    else if (isSlug(requested)) sessionStorage.setItem(STORAGE_KEY, requested);
    else {
      const stored = sessionStorage.getItem(STORAGE_KEY);
      return isSlug(stored) ? stored : null;
    }
  } catch {}
  return isSlug(requested) ? requested : null;
}

export const activeOrchestrationTeamSlug = readActiveSlug();

/** The favorites layout the flag names; `dropdown` falls back to squares under the label. */
export const favoritesLayout: FavoritesLayout =
  activeOrchestrationTeamSlug === null || activeOrchestrationTeamSlug === "dropdown"
    ? "squares-below"
    : activeOrchestrationTeamSlug;

interface TeamState {
  readonly preset: TeamPreset;
  readonly pickStyle: PickStyle;
  readonly favorites: ReadonlyArray<string>;
  readonly roles: ReadonlyArray<TeamRole>;
  readonly nextId: number;
}

function presetState(preset: Exclude<TeamPreset, "custom">, nextId: number) {
  const roles = PRESET_ROLES[preset].map((role, index) => ({ ...role, id: nextId + index }));
  return { preset, roles, nextId: nextId + roles.length };
}

let state: TeamState = {
  ...presetState("team-run", 0),
  pickStyle: activeOrchestrationTeamSlug === "dropdown" ? "list" : "favorites",
  favorites: DEFAULT_FAVORITES,
};

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getState = () => state;

function setState(next: TeamState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Lives for the page, so closing and reopening the picker keeps the team; a reload resets it. */
export function useOrchestrationTeam() {
  return useSyncExternalStore(subscribe, getState, getState);
}

function editRole(id: number, edit: (role: TeamRole) => TeamRole) {
  setState({
    ...state,
    preset: "custom",
    roles: state.roles.map((role) => (role.id === id ? edit(role) : role)),
  });
}

export function selectPreset(preset: TeamPreset) {
  if (preset === "custom") setState({ ...state, preset });
  else setState({ ...state, ...presetState(preset, state.nextId) });
}

export function setPickStyle(pickStyle: PickStyle) {
  setState({ ...state, pickStyle });
}

export function addRole() {
  const role: TeamRole = {
    id: state.nextId,
    name: "",
    modelIds: [],
    effort: "medium",
    isNew: true,
  };
  setState({ ...state, preset: "custom", roles: [...state.roles, role], nextId: state.nextId + 1 });
}

export function removeRole(id: number) {
  setState({ ...state, preset: "custom", roles: state.roles.filter((role) => role.id !== id) });
}

export function renameRole(id: number, name: string) {
  editRole(id, (role) => ({ ...role, name }));
}

/** Clears the new-role mark once its field has focus, so a remount does not steal focus again. */
export function settleRole(id: number) {
  if (!state.roles.some((role) => role.id === id && role.isNew)) return;
  setState({
    ...state,
    roles: state.roles.map((role) => (role.id === id ? { ...role, isNew: false } : role)),
  });
}

const toggled = (ids: ReadonlyArray<string>, id: string) =>
  ids.includes(id) ? ids.filter((existing) => existing !== id) : [...ids, id];

export function toggleRoleModel(id: number, modelId: string) {
  editRole(id, (role) => ({ ...role, modelIds: toggled(role.modelIds, modelId) }));
}

export function setRoleEffort(id: number, effort: RoleEffort) {
  editRole(id, (role) => ({ ...role, effort }));
}

export function toggleFavorite(modelId: string) {
  setState({ ...state, favorites: toggled(state.favorites, modelId) });
}
