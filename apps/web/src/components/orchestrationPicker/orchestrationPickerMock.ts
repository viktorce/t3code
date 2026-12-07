/* oxlint-disable t3code/no-untranslated-copy -- dev-only placement study; its copy never ships */
import { ProviderDriverKind } from "@t3tools/contracts";

export interface OrchestrationRole {
  readonly name: string;
  readonly description: string;
  readonly models: ReadonlyArray<{
    readonly name: string;
    readonly driverKind: ProviderDriverKind;
  }>;
  readonly effort: string;
}

export const ORCHESTRATION_TITLE = "Orchestration";
export const ORCHESTRATION_PALETTE_TITLE = "Orchestration models";
export const TEAM_LABEL = "Team";
export const TEAM_SETTING_DESCRIPTION = "The preset new threads start with.";
export const ROLES_LABEL = "Roles";
export const PICKER_MODE_LABEL = "Picker mode";
export const MODEL_MODE_LABEL = "Model";
export const PALETTE_TEAM_GROUP = "orchestration-team";
export const PALETTE_ROLES_GROUP = "orchestration-roles";

export const TEAM_PRESETS = ["Team run", "Team run Astra", "Custom"] as const;
export const DEFAULT_TEAM_PRESET = TEAM_PRESETS[0];

const antigravity = ProviderDriverKind.make("antigravity");
const claudeAgent = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");

/** One model per provider, for the icons on the team trigger. */
export const TEAM_MODELS: OrchestrationRole["models"] = [
  { name: "Gemini 4 Neon", driverKind: antigravity },
  { name: "Fable 5.2", driverKind: claudeAgent },
  { name: "GPT-6.2 Sol", driverKind: codex },
];

export const ORCHESTRATION_ROLES: ReadonlyArray<OrchestrationRole> = [
  {
    name: "Orchestrator",
    description: "Coordinates turns and delegates work to the other roles.",
    models: [{ name: "Gemini 4 Neon", driverKind: antigravity }],
    effort: "High",
  },
  {
    name: "Oracle",
    description: "Plans the architecture and settles hard decisions.",
    models: [{ name: "Fable 5.2", driverKind: claudeAgent }],
    effort: "High",
  },
  {
    name: "Coder",
    description: "Writes and refactors the code.",
    models: [{ name: "Opus 5.5", driverKind: claudeAgent }],
    effort: "Medium",
  },
  {
    name: "Computer use",
    description: "Drives the browser for verification and captures.",
    models: [{ name: "GPT-6.2 Sol", driverKind: codex }],
    effort: "High",
  },
  {
    name: "Reviewers",
    description: "Fable 5.2, GPT-6.2 Sol and Opus 5.5 review diffs and grade the findings.",
    models: [
      { name: "Fable 5.2", driverKind: claudeAgent },
      { name: "GPT-6.2 Sol", driverKind: codex },
      { name: "Opus 5.5", driverKind: claudeAgent },
    ],
    effort: "High",
  },
];

/** What a role's chip shows: one model's name, or a count that fits any width. */
export function roleModelLabel(role: OrchestrationRole): string {
  return role.models.length === 1 ? role.models[0]!.name : `${role.models.length} models`;
}

export function roleSummary(role: OrchestrationRole): string {
  return `${role.models.map((model) => model.name).join(", ")} · ${role.effort}`;
}

export function roleColumnLabel(role: OrchestrationRole): string {
  return `${role.name} · ${role.effort}`;
}

export function roleChipLabel(role: OrchestrationRole): string {
  return `${role.name}: ${roleSummary(role)}`;
}
