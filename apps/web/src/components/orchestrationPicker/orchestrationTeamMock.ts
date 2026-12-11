/* oxlint-disable t3code/no-untranslated-copy -- dev-only UI exploration; its copy never ships */
import { type ModelSelection, ProviderDriverKind } from "@t3tools/contracts";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  getDisplayModelName,
  getTriggerDisplayModelName,
  type ModelEsque,
} from "../chat/providerIconUtils";
import {
  BotIcon,
  BugIcon,
  CodeIcon,
  CompassIcon,
  CpuIcon,
  CrownIcon,
  EyeIcon,
  FlameIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  LayersIcon,
  RocketIcon,
  ShieldIcon,
  TargetIcon,
  TelescopeIcon,
  TerminalIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react";

export type RoleEffort = "low" | "medium" | "high" | "max";

export interface TeamModel {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly driverKind: ProviderDriverKind;
  readonly providerName: string;
  readonly selection?: ModelSelection | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
}

export interface TeamRole {
  readonly id: number;
  readonly name: string;
  readonly modelIds: ReadonlyArray<string>;
  readonly effort: RoleEffort;
  readonly kind?: "orchestrator";
}

export const TEAM_ICONS = [
  { id: "rocket", label: "Rocket", Glyph: RocketIcon },
  { id: "zap", label: "Bolt", Glyph: ZapIcon },
  { id: "flame", label: "Flame", Glyph: FlameIcon },
  { id: "crown", label: "Crown", Glyph: CrownIcon },
  { id: "shield", label: "Shield", Glyph: ShieldIcon },
  { id: "target", label: "Target", Glyph: TargetIcon },
  { id: "bot", label: "Bot", Glyph: BotIcon },
  { id: "cpu", label: "Chip", Glyph: CpuIcon },
  { id: "terminal", label: "Terminal", Glyph: TerminalIcon },
  { id: "code", label: "Code", Glyph: CodeIcon },
  { id: "git-branch", label: "Branch", Glyph: GitBranchIcon },
  { id: "layers", label: "Layers", Glyph: LayersIcon },
  { id: "wrench", label: "Wrench", Glyph: WrenchIcon },
  { id: "bug", label: "Bug", Glyph: BugIcon },
  { id: "flask", label: "Flask", Glyph: FlaskConicalIcon },
  { id: "eye", label: "Eye", Glyph: EyeIcon },
  { id: "compass", label: "Compass", Glyph: CompassIcon },
  { id: "telescope", label: "Telescope", Glyph: TelescopeIcon },
] as const;

export type TeamIconId = (typeof TEAM_ICONS)[number]["id"];

export interface TeamConfig {
  readonly name: string;
  /** `null` is Auto: the icon of the model that runs the team. */
  readonly icon: TeamIconId | null;
  readonly prompt: string;
  readonly roles: ReadonlyArray<TeamRole>;
}

export interface Team {
  readonly id: string;
  readonly builtIn: boolean;
  readonly defaultPrompt: string;
  readonly saved: TeamConfig;
  readonly draft: TeamConfig;
}

const antigravity = {
  driverKind: ProviderDriverKind.make("antigravity"),
  providerName: "Antigravity",
};
const claude = { driverKind: ProviderDriverKind.make("claudeAgent"), providerName: "Claude" };
const codex = { driverKind: ProviderDriverKind.make("codex"), providerName: "Codex" };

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

/** One caption word: the first that is not a provider prefix, a version, or a family like GPT-5.4. */
function captionWord(name: string) {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => !word.endsWith(":"));
  // A slug like openai/gpt-5.4-codex keeps its words between hyphens, after any namespace.
  const parts = words.length === 1 ? words[0]!.replace(/^.*\//, "").split("-") : words;
  return (
    parts.find((word) => !/^(v?\d|(claude|gemini|gpt|grok|muse)(-[\d.]+)?$)/i.test(word)) ??
    words[0] ??
    name
  );
}

/** The Model tab's pick as a team model: a stock one when names match, else a new catalog entry. */
export function teamModelOf(entry: ProviderInstanceEntry, picked: ModelEsque): TeamModel {
  const name = getDisplayModelName(picked);
  const triggerName = getTriggerDisplayModelName(picked, entry.driverKind);
  const selection: ModelSelection = { instanceId: entry.instanceId, model: picked.slug };
  const stock = TEAM_MODELS.find(
    (model) =>
      model.driverKind === entry.driverKind && (model.name === name || model.name === triggerName),
  );
  return stock !== undefined
    ? { ...stock, selection }
    : {
        id: `${entry.instanceId}:${picked.slug}`,
        name,
        shortName: captionWord(triggerName),
        driverKind: entry.driverKind,
        providerName: entry.displayName,
        selection,
        acpRegistryAgentId: entry.acpRegistryAgentId,
        acpRegistryIconUrl: entry.acpRegistryIconUrl,
      };
}

/**
 * Resolves a team's Orchestrator to a usable live `ModelSelection`: first any exact selection
 * handed off from the Model tab, then an enabled available provider of the same driver, else the
 * composer's active usable selection (for example `Replay (dev)` when mock providers are absent).
 */
export function resolveOrchestratorModelSelection(
  orchestrator: TeamModel,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  fallback: ModelSelection | null,
): ModelSelection | null {
  const usable = entries.filter((entry) => entry.enabled && entry.isAvailable);
  const pick = (instanceId: ModelSelection["instanceId"], model: string): ModelSelection =>
    fallback?.instanceId === instanceId && fallback.model === model && fallback.options
      ? { instanceId, model, options: fallback.options }
      : { instanceId, model };

  const exact = orchestrator.selection;
  if (exact) {
    const entry = usable.find((candidate) => candidate.instanceId === exact.instanceId);
    if (
      entry &&
      (entry.models.length === 0 || entry.models.some((model) => model.slug === exact.model))
    ) {
      return pick(entry.instanceId, exact.model);
    }
  }

  const entry = usable.find((candidate) => candidate.driverKind === orchestrator.driverKind);
  if (!entry) return fallback;
  const shortLower = orchestrator.shortName.toLowerCase();
  const matchedModel =
    entry.models.find(
      (model) =>
        getDisplayModelName(model) === orchestrator.name ||
        getTriggerDisplayModelName(model, entry.driverKind) === orchestrator.name,
    ) ??
    entry.models.find(
      (model) =>
        model.slug.toLowerCase().includes(shortLower) ||
        model.name.toLowerCase().includes(shortLower),
    );
  const slug =
    matchedModel?.slug ??
    (fallback?.instanceId === entry.instanceId ? fallback.model : undefined) ??
    entry.models[0]?.slug;
  return slug !== undefined ? pick(entry.instanceId, slug) : fallback;
}

/** Every team has exactly one Orchestrator. */
export const orchestratorOf = (config: TeamConfig) =>
  config.roles.find((role) => role.kind === "orchestrator")!;

/** The model behind an Auto team icon: the Orchestrator's. */
export function teamIconSource(config: TeamConfig, models: ReadonlyArray<TeamModel>) {
  const role = orchestratorOf(config);
  const model = models.find((entry) => entry.id === role.modelIds[0])!;
  return { role, model };
}

export const teamIconOf = (config: TeamConfig, models: ReadonlyArray<TeamModel>) => ({
  icon: config.icon,
  autoModel: teamIconSource(config, models).model,
});

type StockRole = Omit<TeamRole, "id">;

const orchestrator = (modelId: string, effort: RoleEffort): StockRole => ({
  name: "Orchestrator",
  modelIds: [modelId],
  effort,
  kind: "orchestrator",
});
const coder: StockRole = { name: "Coder", modelIds: ["opus"], effort: "medium" };
const reviewers = (modelIds: ReadonlyArray<string>): StockRole => ({
  name: "Reviewers",
  modelIds,
  effort: "high",
});

const TEAM_RUN_ROLES: ReadonlyArray<StockRole> = [
  orchestrator("neon", "high"),
  { name: "Oracle", modelIds: ["fable"], effort: "high" },
  coder,
  { name: "Computer use", modelIds: ["sol"], effort: "high" },
  reviewers(["opus", "fable", "neon"]),
];

export const BUILT_IN_TEAMS: ReadonlyArray<{
  id: string;
  name: string;
  prompt: string;
  roles: ReadonlyArray<StockRole>;
}> = [
  {
    id: "team-run",
    name: "Team run",
    prompt:
      "Neon is orchestrator, Fable is oracle, Opus writes code, Sol does computer use. A separate Opus, a separate Fable and a separate Neon review.",
    roles: TEAM_RUN_ROLES,
  },
  {
    id: "full-crew",
    name: "Full crew",
    prompt:
      "Neon is orchestrator, Fable is oracle and writer, Opus writes code and debloats, Sol does computer use and tests, Flash researches. A separate Opus, a separate Fable and a separate Neon review.",
    roles: [
      ...TEAM_RUN_ROLES,
      { name: "Writer", modelIds: ["fable"], effort: "medium" },
      // A model outside the favorites, so every Full crew capture shows how one renders.
      { name: "Researcher", modelIds: ["flash"], effort: "high" },
      { name: "Tester", modelIds: ["sol"], effort: "medium" },
      { name: "Debloater", modelIds: ["opus"], effort: "low" },
    ],
  },
  {
    id: "fast-review",
    name: "Fast review",
    prompt: "Haiku is orchestrator, Opus writes code. Fable and Neon review.",
    roles: [orchestrator("haiku", "low"), coder, reviewers(["fable", "neon"])],
  },
];

export const EFFORT_LEVELS: ReadonlyArray<{ value: RoleEffort; label: string; bars: number }> = [
  { value: "low", label: "Low", bars: 1 },
  { value: "medium", label: "Medium", bars: 2 },
  { value: "high", label: "High", bars: 3 },
  { value: "max", label: "Max", bars: 4 },
];

export const COPY = {
  pickerMode: "Run with",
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
  teamPromptHint: "Sent to every role in this team",
  teamPromptPlaceholder: "Say who does what, in a sentence or two.",
  teamIcon: "Team icon",
  autoIcon: "Auto",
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
  untitledRole: "Untitled role",
  nameTaken: "Name in use",
  editFavorites: "Edit favorites",
  unsavedChanges: "Unsaved changes",
} as const;

export const TEAM_PROMPT_ID = "orchestration-team-prompt";
export const TEAM_PROMPT_TOGGLE_ID = "orchestration-team-prompt-toggle";
export const TEAM_TRIGGER_ID = "orchestration-team-trigger";

export type UndoKind = "delete" | "discard" | "reset";

export const undoLabel = (kind: UndoKind) => `Undo ${kind}`;
const undoTarget = (kind: UndoKind, name: string) =>
  kind === "delete" ? name : kind === "discard" ? `changes to ${name}` : `prompt for ${name}`;
export const undoTooltip = (kind: UndoKind, name: string) => `Restores ${undoTarget(kind, name)}`;
export const undoButtonLabel = (kind: UndoKind, name: string) =>
  `${undoLabel(kind)}, ${undoTarget(kind, name)}`;
export const undoStatus = (kind: UndoKind, name: string) =>
  kind === "delete"
    ? `Deleted ${name}. Undo is available.`
    : kind === "discard"
      ? `Discarded changes to ${name}. Undo is available.`
      : `Reset prompt for ${name}. Undo is available.`;
export const restoredStatus = (kind: UndoKind, name: string) =>
  `Restored ${undoTarget(kind, name)}.`;

export const roleCountLabel = (count: number) => (count === 1 ? "1 role" : `${count} roles`);

const named = (roleName: string) => roleName || COPY.untitledRole;
export const removeRoleLabel = (roleName: string) => `Remove ${named(roleName)}`;
export const roleSquaresLabel = (role: TeamRole) =>
  `${named(role.name)} ${role.kind === "orchestrator" ? "model" : "models"}`;
export const roleModelsLabel = (role: TeamRole, modelNames: string) =>
  `${roleSquaresLabel(role)}: ${modelNames || COPY.chooseModels}`;
export const roleEffortLabel = (roleName: string, effort: string) =>
  `${named(roleName)} effort: ${effort}`;
export const toggleModelLabel = (roleName: string, modelName: string) =>
  `${modelName} for ${named(roleName)}`;
export const removeModelLabel = (roleName: string, modelName: string) =>
  `Remove ${modelName} from ${named(roleName)}`;
export const otherModelLabel = (role: TeamRole) =>
  role.kind === "orchestrator"
    ? `Choose another model for ${named(role.name)}`
    : `Add another model to ${named(role.name)}`;
export const changeOtherModelLabel = (roleName: string, modelName: string) =>
  `${modelName} for ${named(roleName)}, choose another model`;
export const teamIconLabel = (iconLabel: string) => `${COPY.teamIcon}: ${iconLabel}`;
export const switchTeamLabel = (teamName: string) => `Switch team: ${teamName}`;
export const teamMenuLabel = (teamName: string) => `${COPY.team}: ${teamName}`;
export const deleteTeamLabel = (teamName: string) => `Delete ${teamName}`;
