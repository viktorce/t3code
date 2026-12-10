import {
  resolveProjectThemeKeysForGroup,
  SCRATCH_PROJECT_TITLE,
  type ProjectThemeKeyInput,
} from "@t3tools/client-runtime/state/project-grouping";
import type { ScopedProjectRef } from "@t3tools/contracts";

import {
  describeProjectThemeOverride,
  type ProjectThemeDescription,
  type ProjectThemeEntry,
} from "../projectThemes";
import { useCustomThemes } from "./useCustomThemes";
import { useEnvironmentThemeDefinitions } from "./useEnvironmentTheme";
import { useProjectThemeOverride } from "./projectThemeStore";
import { useTheme } from "./useTheme";

/** Localizes the default scratch project sentinel while keeping user-customized scratch titles intact. */
export function formatProjectThemeDisplayName(
  project: { readonly isScratch?: boolean; readonly displayName: string },
  localizedNoProjectLabel: string,
): string {
  return project.isScratch && project.displayName === SCRATCH_PROJECT_TITLE
    ? localizedNoProjectLabel
    : project.displayName;
}

export type VisibleProjectThemeDescription = Extract<
  ProjectThemeDescription,
  { readonly kind: "stock" | "theme" }
>;

export interface ResolvedProjectThemeState {
  readonly keys: ReadonlyArray<string>;
  readonly override: ProjectThemeEntry | null;
  readonly description: ProjectThemeDescription;
  readonly visibleOverride: VisibleProjectThemeDescription | null;
}

export interface ProjectThemeStateInput {
  readonly members: ReadonlyArray<ProjectThemeKeyInput>;
  readonly fallbackProject: ProjectThemeKeyInput;
  readonly preferredProjectRef?: ScopedProjectRef | null;
}

/** Finds the project group containing `projectRef`, shared by Settings and Command Palette. */
export function findProjectGroupByRef<
  TGroup extends { readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef> },
>(projectGroups: ReadonlyArray<TGroup>, projectRef: ScopedProjectRef | null): TGroup | null {
  if (projectRef === null) return null;
  return (
    projectGroups.find((group) =>
      group.memberProjectRefs.some(
        (ref) =>
          ref.environmentId === projectRef.environmentId && ref.projectId === projectRef.projectId,
      ),
    ) ?? null
  );
}

/** Shared lookup for a project group's theme storage keys, override entry, and display description. */
export function useProjectThemeState(
  input: ProjectThemeStateInput | null,
): ResolvedProjectThemeState {
  const { resolvedTheme } = useTheme();
  const customThemes = useCustomThemes();
  const environmentThemes = useEnvironmentThemeDefinitions();
  const availableThemes = [...customThemes, ...environmentThemes];
  const keys = input
    ? resolveProjectThemeKeysForGroup({
        members: input.members,
        fallbackProject: input.fallbackProject,
        preferredProjectRef: input.preferredProjectRef ?? null,
      })
    : [];
  const override = useProjectThemeOverride(keys);
  // Pass availableThemes directly so React Compiler tracks custom and environment theme updates.
  const description = describeProjectThemeOverride(override, resolvedTheme, availableThemes);
  const visibleOverride =
    description.kind === "stock" || description.kind === "theme" ? description : null;
  return { keys, override, description, visibleOverride };
}
