/* oxlint-disable t3code/no-untranslated-copy -- dev-only UI exploration; its copy never ships */
import { ProviderDriverKind } from "@t3tools/contracts";

export type RoleEffort = "low" | "medium" | "high" | "max";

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
  readonly prompt: string;
  /** The built-in prompt that Reset restores; roles the user adds have none. */
  readonly stockPrompt?: string;
}

export interface TeamConfig {
  readonly name: string;
  readonly prompt: string;
  readonly roles: ReadonlyArray<TeamRole>;
}

export interface Team {
  readonly id: string;
  readonly builtIn: boolean;
  readonly saved: TeamConfig;
  readonly draft: TeamConfig;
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

export const DEFAULT_TEAM_PROMPT = `Run this team on the user's request.

The Orchestrator owns the plan. It splits the work, hands each task to the role that fits, and waits for that role's report before moving on.
Plan before code. Review before reporting. When reviewers disagree, the lowest grade decides.
Report back to the user only when the work passes review, or when a decision is theirs to make.`;

type StockRole = Omit<TeamRole, "id" | "prompt">;

const orchestrator = (modelId: string, effort: RoleEffort): StockRole => ({
  name: "Orchestrator",
  modelIds: [modelId],
  effort,
  stockPrompt:
    "Split the request into tasks and hand each one to the role that fits. Do not write code yourself.",
});
const coder: StockRole = {
  name: "Coder",
  modelIds: ["opus"],
  effort: "medium",
  stockPrompt: "Implement the plan in small steps. Run the checks before you report back.",
};
const reviewers = (modelIds: ReadonlyArray<string>): StockRole => ({
  name: "Reviewers",
  modelIds,
  effort: "high",
  stockPrompt:
    "Review the diff on your own. Grade it from 1 to 10 and list blocking findings first.",
});

const TEAM_RUN_ROLES: ReadonlyArray<StockRole> = [
  orchestrator("neon", "high"),
  {
    name: "Oracle",
    modelIds: ["fable"],
    effort: "high",
    stockPrompt:
      "Design the approach before any code is written. Answer hard questions from the other roles.",
  },
  coder,
  {
    name: "Computer use",
    modelIds: ["sol"],
    effort: "high",
    stockPrompt:
      "Drive the browser and simulators to check the change as a user would. Capture screenshots as proof.",
  },
  reviewers(["fable", "sol", "opus"]),
];

export const BUILT_IN_TEAMS: ReadonlyArray<{
  id: string;
  name: string;
  roles: ReadonlyArray<StockRole>;
}> = [
  { id: "team-run", name: "Team run", roles: TEAM_RUN_ROLES },
  {
    id: "full-crew",
    name: "Full crew",
    roles: [
      ...TEAM_RUN_ROLES,
      {
        name: "Writer",
        modelIds: ["fable"],
        effort: "medium",
        stockPrompt: "Write the PR text and user-facing copy. Keep it short and plain.",
      },
      // A model outside the favorites, so every Full crew capture shows how one renders.
      {
        name: "Researcher",
        modelIds: ["flash"],
        effort: "high",
        stockPrompt: "Find the facts the plan depends on. Cite the file or page for each one.",
      },
      {
        name: "Tester",
        modelIds: ["sol"],
        effort: "medium",
        stockPrompt:
          "Reproduce the bug first, then prove the fix with the smallest test that fails without it.",
      },
      {
        name: "Debloater",
        modelIds: ["opus"],
        effort: "low",
        stockPrompt: "Trim the diff. Fewer lines, same behavior.",
      },
    ],
  },
  {
    id: "fast-review",
    name: "Fast review",
    roles: [orchestrator("haiku", "low"), coder, reviewers(["fable", "sol"])],
  },
];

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
  team: "Team",
  teamsGroup: "Teams",
  modified: "Modified",
  save: "Save",
  cancel: "Cancel",
  saveAsNew: "Save as new team…",
  discardChanges: "Discard changes",
  newTeamName: "New team name",
  prompt: "Prompt",
  teamPrompt: "Team prompt",
  teamPromptHint: "Every role reads this first",
  rolePromptHint: "Added after the team prompt",
  promptPlaceholder: "Describe what this role does",
  promptScopes: "Prompt for",
  backToRoles: "Back to roles",
  resetToDefault: "Reset to default",
  pickStyle: "How to pick models",
  pickList: "All models",
  pickFavorites: "Favorite squares",
  addRole: "Add role",
  roleName: "Role name",
  otherColumn: "Other",
  chooseModels: "Choose models",
  searchModels: "Search models",
  favoritesGroup: "Favorites",
  noMatches: "No models match",
  addToFavorites: "Add to favorites",
  removeFromFavorites: "Remove from favorites",
  untitledRole: "Untitled role",
} as const;

export const roleCountLabel = (count: number) => (count === 1 ? "1 role" : `${count} roles`);

export const named = (roleName: string) => roleName || COPY.untitledRole;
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
export const teamMenuLabel = (teamName: string) => `${COPY.team}: ${teamName}`;
export const deleteTeamLabel = (teamName: string) => `Delete ${teamName}`;
export const unsavedChangesLabel = (teamName: string) => `${teamName} has unsaved changes`;
