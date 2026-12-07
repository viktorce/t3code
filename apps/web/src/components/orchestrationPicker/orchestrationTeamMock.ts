/* oxlint-disable t3code/no-untranslated-copy -- dev-only UI exploration; its copy never ships */
import { ProviderDriverKind } from "@t3tools/contracts";

export type RoleEffort = "low" | "medium" | "high" | "max";
export type TeamPreset = "team-run" | "full-crew" | "custom";

export interface TeamModel {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly driverKind: ProviderDriverKind;
  readonly providerName: string;
}

export interface TeamRole {
  readonly id: number;
  readonly name: string;
  readonly modelIds: ReadonlyArray<string>;
  readonly effort: RoleEffort;
  /** Set on a role the user just added, so its name field takes focus once on mount. */
  readonly isNew?: boolean;
}

const antigravity = {
  driverKind: ProviderDriverKind.make("antigravity"),
  providerName: "Antigravity",
};
const claude = { driverKind: ProviderDriverKind.make("claudeAgent"), providerName: "Claude" };
const codex = { driverKind: ProviderDriverKind.make("codex"), providerName: "Codex" };

export const PROVIDER_NAMES = ["Antigravity", "Claude", "Codex"] as const;

export const TEAM_MODELS: ReadonlyArray<TeamModel> = [
  { id: "neon", name: "Gemini 4 Neon", shortName: "Neon", ...antigravity },
  { id: "fable", name: "Fable 5.2", shortName: "Fable", ...claude },
  { id: "opus", name: "Opus 5.5", shortName: "Opus", ...claude },
  { id: "sol", name: "GPT-6.2 Sol", shortName: "Sol", ...codex },
  { id: "haiku", name: "Haiku 5.5", shortName: "Haiku", ...claude },
  { id: "sonnet", name: "Sonnet 5.5", shortName: "Sonnet", ...claude },
  { id: "luna", name: "GPT-6.2 Luna", shortName: "Luna", ...codex },
  { id: "flash", name: "Gemini 4 Flash", shortName: "Flash", ...antigravity },
];

export const DEFAULT_FAVORITES: ReadonlyArray<string> = ["neon", "fable", "opus", "sol", "haiku"];

const TEAM_RUN_ROLES: ReadonlyArray<Omit<TeamRole, "id">> = [
  { name: "Orchestrator", modelIds: ["neon"], effort: "high" },
  { name: "Oracle", modelIds: ["fable"], effort: "high" },
  { name: "Coder", modelIds: ["opus"], effort: "medium" },
  { name: "Computer use", modelIds: ["sol"], effort: "high" },
  { name: "Reviewers", modelIds: ["fable", "sol", "opus"], effort: "high" },
];

export const PRESET_ROLES: Record<
  Exclude<TeamPreset, "custom">,
  ReadonlyArray<Omit<TeamRole, "id">>
> = {
  "team-run": TEAM_RUN_ROLES,
  "full-crew": [
    ...TEAM_RUN_ROLES,
    { name: "Writer", modelIds: ["fable"], effort: "medium" },
    // A model outside the favorites, so every Full crew capture shows how one renders.
    { name: "Researcher", modelIds: ["flash"], effort: "high" },
    { name: "Tester", modelIds: ["sol"], effort: "medium" },
    { name: "Debloater", modelIds: ["opus"], effort: "low" },
  ],
};

export const PRESET_LABELS: Record<TeamPreset, string> = {
  "team-run": "Team run",
  "full-crew": "Full crew",
  custom: "Custom",
};

export const EFFORT_LEVELS: ReadonlyArray<{ value: RoleEffort; label: string; bars: number }> = [
  { value: "low", label: "Low", bars: 1 },
  { value: "medium", label: "Medium", bars: 2 },
  { value: "high", label: "High", bars: 3 },
  { value: "max", label: "Max", bars: 4 },
];

export const COPY = {
  pickerMode: "Picker mode",
  modelMode: "Model",
  teamMode: "Team",
  preset: "Team preset",
  pickStyle: "How to pick models",
  pickList: "All models",
  pickFavorites: "Favorite squares",
  addRole: "Add role",
  roleName: "Role name",
  roleColumn: "Role",
  otherColumn: "Other",
  otherModels: "Other models",
  chooseModels: "Choose models",
  searchModels: "Search models",
  favoritesGroup: "Favorites",
  noMatches: "No models match",
  addToFavorites: "Add to favorites",
  removeFromFavorites: "Remove from favorites",
  untitledRole: "Untitled role",
} as const;

export const roleCountLabel = (count: number) => (count === 1 ? "1 role" : `${count} roles`);

const named = (roleName: string) => roleName || COPY.untitledRole;
export const removeRoleLabel = (roleName: string) => `Remove ${named(roleName)}`;
export const roleModelsLabel = (roleName: string, modelNames: string) =>
  `${named(roleName)} models: ${modelNames || COPY.chooseModels}`;
export const roleEffortLabel = (roleName: string, effort: string) =>
  `${named(roleName)} effort: ${effort}`;
export const toggleModelLabel = (roleName: string, modelName: string) =>
  `${modelName} for ${named(roleName)}`;
export const removeModelLabel = (roleName: string, modelName: string) =>
  `Remove ${modelName} from ${named(roleName)}`;
export const addOtherModelLabel = (roleName: string) => `Add another model to ${named(roleName)}`;
