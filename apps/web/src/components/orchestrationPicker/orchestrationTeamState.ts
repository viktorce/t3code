import { useSyncExternalStore } from "react";

import { activeOrchestrationTeamSlug } from "../chat/orchestrationTeamStudy";
import {
  BUILT_IN_TEAMS,
  DEFAULT_FAVORITES,
  type RoleEffort,
  type Team,
  type TeamConfig,
  type TeamIconId,
  type TeamModel,
  type TeamRole,
  teamIconSource,
  teamMenuLabel,
  type UndoKind,
  undoStatus,
  restoredStatus,
} from "./orchestrationTeamMock";

type PickStyle = "favorites" | "list";
type Undo = { readonly kind: UndoKind; readonly team: Team; readonly index: number };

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
  /** The active team before its last discard or prompt reset, until it is edited, saved, or left. */
  readonly undo: Undo | null;
  /** The last deleted team. Edits and closing the picker keep it; Undo, another delete, or reusing its name ends it. */
  readonly deleted: Undo | null;
  /** The last delete, discard, reset, or restore, for the screen reader status line. */
  readonly status: string;
  readonly view: "roles" | "prompt";
}

let roleCount = 0;
const builtInTeams = BUILT_IN_TEAMS.map(({ id, name, prompt, roles }): Team => {
  const config: TeamConfig = {
    name,
    icon: null,
    prompt,
    roles: roles.map((role) => ({ ...role, id: roleCount++ })),
  };
  return { id, builtIn: true, defaultPrompt: prompt, saved: config, draft: config };
});

let state: TeamState = {
  mode: "team",
  teams: builtInTeams,
  activeTeamId: builtInTeams[0]!.id,
  pickStyle: activeOrchestrationTeamSlug === "dropdown" ? "list" : "favorites",
  favorites: DEFAULT_FAVORITES,
  frozenFavorites: null,
  focusRoleId: null,
  nextId: roleCount,
  undo: null,
  deleted: null,
  status: "",
  view: "roles",
};

const SETTLED = { undo: null, status: "" } as const;

const listeners = new Set<() => void>();

export function subscribeTeam(listener: () => void) {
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
  return useSyncExternalStore(subscribeTeam, getState, getState);
}

export const activeTeam = (current: TeamState) =>
  current.teams.find((team) => team.id === current.activeTeamId)!;

export const isTeamDirty = (team: Team) =>
  JSON.stringify(team.draft) !== JSON.stringify(team.saved);

type TeamTrigger = {
  readonly name: string;
  readonly label: string;
  readonly icon: TeamIconId | null;
  readonly autoModel: TeamModel | null;
};

let trigger: TeamTrigger | null = null;

/** Stays the same object until the trigger's name or icon changes, so prompt edits skip its render. */
export function getTeamTrigger(): TeamTrigger | null {
  if (state.mode !== "team") return null;
  const { draft } = activeTeam(state);
  const autoModel = teamIconSource(draft)?.model ?? null;
  if (
    trigger?.name !== draft.name ||
    trigger.icon !== draft.icon ||
    trigger.autoModel !== autoModel
  ) {
    trigger = { name: draft.name, label: teamMenuLabel(draft.name), icon: draft.icon, autoModel };
  }
  return trigger;
}

function updateActive(update: (team: Team) => Partial<Team>, extra?: Partial<TeamState>) {
  setState({
    teams: state.teams.map((team) =>
      team.id === state.activeTeamId ? { ...team, ...update(team) } : team,
    ),
    ...extra,
  });
}

const editDraft = (edit: (draft: TeamConfig) => Partial<TeamConfig>, extra?: Partial<TeamState>) =>
  updateActive((team) => ({ draft: { ...team.draft, ...edit(team.draft) } }), {
    ...SETTLED,
    ...extra,
  });

const editRole = (id: number, edit: (role: TeamRole) => Partial<TeamRole>) =>
  editDraft((draft) => ({
    roles: draft.roles.map((role) => (role.id === id ? { ...role, ...edit(role) } : role)),
  }));

/** Switches teams; every team keeps its unsaved draft. */
export function selectTeam(id: string) {
  if (id !== state.activeTeamId) setState({ activeTeamId: id, ...SETTLED });
}

export function saveTeam() {
  updateActive((team) => ({ saved: team.draft }), SETTLED);
}

export const teamNameTaken = (teams: ReadonlyArray<Team>, name: string) =>
  teams.some((team) => team.draft.name.trim().toLowerCase() === name.trim().toLowerCase());

/** Saves the active draft as a new team and returns the source team to its saved state. */
export function saveTeamAs(name: string) {
  const source = activeTeam(state);
  const config = { ...source.draft, name: name.trim() };
  const id = `team-${state.nextId}`;
  setState({
    teams: [
      ...state.teams.map((team) => (team.id === source.id ? { ...team, draft: team.saved } : team)),
      { id, builtIn: false, defaultPrompt: source.draft.prompt, saved: config, draft: config },
    ],
    activeTeamId: id,
    nextId: state.nextId + 1,
    ...SETTLED,
    // Reusing a deleted team's name forfeits its Undo, so a restore never duplicates a name.
    deleted: state.deleted && teamNameTaken([state.deleted.team], name) ? null : state.deleted,
  });
}

/** What Undo restores: the active team's discard or reset, else the last deleted team. */
export const pendingUndo = (current: TeamState) => current.undo ?? current.deleted;

const undoable = (kind: UndoKind) => {
  const index = state.teams.findIndex((team) => team.id === state.activeTeamId);
  const team = state.teams[index]!;
  return { undo: { kind, team, index }, status: undoStatus(kind, team.draft.name) };
};

export function discardTeamChanges() {
  updateActive((team) => ({ draft: team.saved }), undoable("discard"));
}

export function resetTeamPrompt() {
  const { defaultPrompt } = activeTeam(state);
  editDraft(() => ({ prompt: defaultPrompt }), undoable("reset"));
}

export function deleteActiveTeam() {
  const { undo: deleted, status } = undoable("delete");
  const teams = state.teams.filter((team) => team.id !== deleted.team.id);
  setState({ teams, activeTeamId: teams[0]!.id, undo: null, deleted, status });
}

/** Puts back the team from before the pending delete, discard, or reset, and switches to it. */
export function undoTeamAction() {
  const { kind, team, index } = pendingUndo(state)!;
  const teams = state.teams.some((entry) => entry.id === team.id)
    ? state.teams.map((entry) => (entry.id === team.id ? team : entry))
    : state.teams.toSpliced(index, 0, team);
  setState({
    teams,
    activeTeamId: team.id,
    undo: null,
    deleted: kind === "delete" ? null : state.deleted,
    status: restoredStatus(kind, team.draft.name),
  });
}

export function setTeamView(view: TeamState["view"]) {
  setState({ view });
}

/** Leaves the Prompt view for the roles; false when it was not showing. */
export function showTeamRoles() {
  if (state.mode !== "team" || state.view !== "prompt") return false;
  setState({ view: "roles" });
  return true;
}

/** Closing the picker drops a discard or reset Undo, keeps Undo delete, and reopens on the roles. */
export function closeTeamPicker() {
  if (state.undo !== null || state.status !== "" || state.view !== "roles") {
    setState({ ...SETTLED, view: "roles" });
  }
}

export function setTeamPrompt(prompt: string) {
  editDraft(() => ({ prompt }));
}

export function setTeamIcon(icon: TeamIconId | null) {
  editDraft(() => ({ icon }));
}

export function setPickerMode(mode: TeamState["mode"]) {
  // A stale announcement must not replay when the Team view's status line remounts.
  setState({ mode, status: "" });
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
  editDraft((draft) => ({ roles: [...draft.roles, role] }), {
    focusRoleId: role.id,
    nextId: role.id + 1,
  });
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
  const saved = activeTeam(state).saved.roles.find((role) => role.id === id)?.modelIds;
  editRole(id, (role) => {
    const next = toggled(role.modelIds, modelId);
    // Back at the saved set takes the saved order, so the team reads as unmodified again.
    const backToSaved =
      saved?.length === next.length && next.every((entry) => saved.includes(entry));
    return { modelIds: backToSaved ? saved : next };
  });
}

export function setRoleEffort(id: number, effort: RoleEffort) {
  editRole(id, () => ({ effort }));
}

export function toggleFavorite(modelId: string) {
  setState({ favorites: toggled(state.favorites, modelId) });
}
