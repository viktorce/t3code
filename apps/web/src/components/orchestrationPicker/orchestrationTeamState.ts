import { useSyncExternalStore } from "react";

import {
  BUILT_IN_TEAMS,
  DEFAULT_FAVORITES,
  DEFAULT_TEAM_PROMPT,
  inCatalogOrder,
  type RoleEffort,
  type Team,
  type TeamConfig,
  type TeamIconId,
  type TeamRole,
} from "./orchestrationTeamMock";

type PickStyle = "favorites" | "list";
type OrchestrationTeamSlug = "on" | "dropdown";

const QUERY_PARAM = "orchestrationTeam";
const STORAGE_KEY = "t3code:dev:orchestration-team";

const isSlug = (value: string | null): value is OrchestrationTeamSlug =>
  value === "on" || value === "dropdown";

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

interface TeamState {
  readonly mode: "model" | "team";
  readonly teams: ReadonlyArray<Team>;
  readonly activeTeamId: string;
  readonly pickStyle: PickStyle;
  readonly favorites: ReadonlyArray<string>;
  /** Favorites as they were when a model menu opened, so starring moves nothing until it closes. */
  readonly frozenFavorites: ReadonlyArray<string> | null;
  /** A role the user just added, so its name field takes focus once on mount. */
  readonly focusRoleId: number | null;
  readonly nextId: number;
}

let roleCount = 0;
const builtInTeams = BUILT_IN_TEAMS.map(({ id, name, roles }): Team => {
  const config: TeamConfig = {
    name,
    icon: null,
    prompt: DEFAULT_TEAM_PROMPT,
    roles: roles.map((role) => ({
      ...role,
      id: roleCount++,
      modelIds: inCatalogOrder(role.modelIds),
    })),
  };
  return { id, builtIn: true, saved: config, draft: config };
});

let state: TeamState = {
  mode: activeOrchestrationTeamSlug === null ? "model" : "team",
  teams: builtInTeams,
  activeTeamId: builtInTeams[0]!.id,
  pickStyle: activeOrchestrationTeamSlug === "dropdown" ? "list" : "favorites",
  favorites: DEFAULT_FAVORITES,
  frozenFavorites: null,
  focusRoleId: null,
  nextId: roleCount,
};

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getState = () => state;

function setState(next: Partial<TeamState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

/** Lives for the page, so closing and reopening the picker keeps the teams; a reload resets them. */
export function useOrchestrationTeam() {
  return useSyncExternalStore(subscribe, getState, getState);
}

export const activeTeam = (current: TeamState) =>
  current.teams.find((team) => team.id === current.activeTeamId)!;

export const isTeamDirty = (team: Team) =>
  JSON.stringify(team.draft) !== JSON.stringify(team.saved);

function updateActive(update: (team: Team) => Partial<Team>) {
  setState({
    teams: state.teams.map((team) =>
      team.id === state.activeTeamId ? { ...team, ...update(team) } : team,
    ),
  });
}

const editDraft = (edit: (draft: TeamConfig) => Partial<TeamConfig>) =>
  updateActive((team) => ({ draft: { ...team.draft, ...edit(team.draft) } }));

const editRole = (id: number, edit: (role: TeamRole) => Partial<TeamRole>) =>
  editDraft((draft) => ({
    roles: draft.roles.map((role) => (role.id === id ? { ...role, ...edit(role) } : role)),
  }));

/** Switches teams; every team keeps its unsaved draft. */
export function selectTeam(id: string) {
  setState({ activeTeamId: id });
}

export function saveTeam() {
  updateActive((team) => ({ saved: team.draft }));
}

/** Saves the active draft as a new team and returns the source team to its saved state. */
export function saveTeamAs(name: string) {
  const source = activeTeam(state);
  const config = { ...source.draft, name: name.trim() };
  const id = `team-${state.nextId}`;
  setState({
    teams: [
      ...state.teams.map((team) => (team.id === source.id ? { ...team, draft: team.saved } : team)),
      { id, builtIn: false, saved: config, draft: config },
    ],
    activeTeamId: id,
    nextId: state.nextId + 1,
  });
}

export function discardTeamChanges() {
  updateActive((team) => ({ draft: team.saved }));
}

export function deleteTeam(id: string) {
  const teams = state.teams.filter((team) => team.id !== id);
  setState({ teams, activeTeamId: id === state.activeTeamId ? teams[0]!.id : state.activeTeamId });
}

export function setTeamPrompt(prompt: string) {
  editDraft(() => ({ prompt }));
}

export function setTeamIcon(icon: TeamIconId | null) {
  editDraft(() => ({ icon }));
}

export function setPickerMode(mode: TeamState["mode"]) {
  setState({ mode });
}

export function setPickStyle(pickStyle: PickStyle) {
  setState({ pickStyle });
}

/** Holds favorites still while a model menu is mounted; the returned cleanup lets them go. */
export function holdFavorites() {
  const held = [...state.favorites];
  setState({ frozenFavorites: held });
  return () => {
    if (state.frozenFavorites === held) setState({ frozenFavorites: null });
  };
}

export function addRole() {
  const role: TeamRole = { id: state.nextId, name: "", modelIds: [], effort: "medium" };
  editDraft((draft) => ({ roles: [...draft.roles, role] }));
  setState({ focusRoleId: role.id, nextId: role.id + 1 });
}

export function removeRole(id: number) {
  editDraft((draft) => ({ roles: draft.roles.filter((role) => role.id !== id) }));
}

export function renameRole(id: number, name: string) {
  editRole(id, () => ({ name }));
}

/** Clears the focus mark once the new role's field has focus, so a remount does not steal focus. */
export function settleRole(id: number) {
  if (state.focusRoleId === id) setState({ focusRoleId: null });
}

const toggled = (ids: ReadonlyArray<string>, id: string) =>
  ids.includes(id) ? ids.filter((existing) => existing !== id) : [...ids, id];

export function toggleRoleModel(id: number, modelId: string) {
  editRole(id, (role) => ({ modelIds: inCatalogOrder(toggled(role.modelIds, modelId)) }));
}

export function setRoleEffort(id: number, effort: RoleEffort) {
  editRole(id, () => ({ effort }));
}

export function toggleFavorite(modelId: string) {
  setState({ favorites: toggled(state.favorites, modelId) });
}
