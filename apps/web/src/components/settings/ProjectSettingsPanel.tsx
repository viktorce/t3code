import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useComposerMenuState } from "../chat/useComposerMenuState";
import { m as resolveMessage } from "../../i18n/messages";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useEnvironmentsWithScope } from "../../state/session";
import { mapAtomCommandResult, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { type EnvironmentId, type SidebarProjectGroupingMode } from "@t3tools/contracts";
import {
  checkProjectAccess,
  reportProjectFailure,
  useProjectGroupUpdate,
  type ProjectGroupUpdate,
} from "../../hooks/useProjectGroupUpdate";
import { Navigate, useLocation, useNavigate } from "@tanstack/react-router";
import { CheckIcon, InfoIcon, PaletteIcon, Trash2Icon } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { T, useGT, useMessages, plural, part } from "gt-react";

import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { releaseProjectDraftUploads } from "../../lib/composerDraftUploads";
import { persistClientSettingsUpdate, useClientSettings } from "../../hooks/useSettings";
import {
  formatProjectThemeDisplayName,
  useProjectThemeState,
} from "../../hooks/useProjectThemeState";
import { useShownThreadProjectRef } from "../../hooks/useShownThreadProjectRef";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import {
  clearProjectThemeOverride,
  clearRemovedProjectThemeKey,
} from "../../hooks/projectThemeStore";
import { useTheme } from "../../hooks/useTheme";
import { useGlobalThemeSummary, useThemeCards } from "../../hooks/useThemeCards";
import {
  getThemeCardDefinition,
  STANDARD_THEME_CARDS,
  type GlobalThemeOwnerPreview,
} from "../../themeCards";
import { readLocalApi } from "../../localApi";
import {
  derivePhysicalProjectKey,
  SCRATCH_PROJECT_THEME_KEY,
  SCRATCH_PROJECT_TITLE,
} from "@t3tools/client-runtime/state/project-grouping";
import type { ProjectThemeDescription } from "../../projectThemes";
import {
  applyProjectThemeOverrideWithFeedback,
  notifyThemeSaveFailure,
  resetProjectThemeOverrideWithUndo,
} from "../../projectThemeToasts";
import {
  PROJECT_GROUPING_MODE_LABELS,
  withProjectGroupingOverride,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { readProjects, useThreadShells, waitForProjectRemoval } from "../../state/entities";
import { refreshProjectFaviconUrl } from "../../state/assets";
import { projectEnvironment } from "../../state/projects";
import { ProjectFavicon } from "../ProjectFavicon";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Combobox,
  ComboboxCollection,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { Input } from "../ui/input";
import { PickerRowContent } from "../ui/picker-row-content";
import {
  Select,
  SelectButton,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { ThemePreviewSwatchPair } from "./ThemePreviewCircles";
import {
  canPickExternalProjectFavicon,
  ProjectFaviconPickerDialog,
} from "./ProjectFaviconPickerDialog";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { ProjectRepositoriesSettings } from "./ProjectRepositoriesSettings";
import { ProjectWorktreeLayoutSettings } from "./ProjectWorktreeLayoutSettings";
import {
  defaultProjectIcon,
  hasDefaultProjectIcon,
  projectGroupTitleNeedsUpdate,
  scopeProjectSettingsGroup,
} from "./ProjectSettingsPanel.logic";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";
import { readUnloadedThreadCount } from "../../state/olderSettledShelf";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TooltipPath } from "../ui/tooltip";

const ProjectIconPickerDialog = lazy(() =>
  import("./ProjectIconPickerDialog").then((module) => ({
    default: module.ProjectIconPickerDialog,
  })),
);

const GLOBAL_DEFAULT_THEME_VALUE = "__global__";
const STANDARD_THEME_VALUE = "__standard__";

interface ProjectThemeOption {
  readonly value: string;
  readonly label: string;
  readonly secondary?: string;
  readonly previews: ReadonlyArray<GlobalThemeOwnerPreview>;
}

type ProjectThemeOptionGroup = {
  readonly value: "global" | "themes";
  readonly items: ReadonlyArray<ProjectThemeOption>;
};

function describeProjectThemeSetting(
  input: {
    readonly overrideDescription: ProjectThemeDescription;
    readonly isScratch: boolean | undefined;
    readonly checkoutCount: number;
    readonly hasOverride: boolean;
    readonly isShownProject: boolean;
  },
  gt: ReturnType<typeof useGT>,
): string {
  const { overrideDescription, isScratch, checkoutCount, hasOverride, isShownProject } = input;
  if (overrideDescription.kind === "unavailable") {
    return gt`Saved theme “${{ label: overrideDescription.label }}” isn't available on this device. Using your global theme until it's installed or changed.`;
  }
  if (overrideDescription.kind === "theme" && !overrideDescription.appliesInCurrentAppearance) {
    return overrideDescription.modes[0] === "dark"
      ? gt`Saved for dark mode. Using your global theme while T3 Code is in light mode.`
      : gt`Saved for light mode. Using your global theme while T3 Code is in dark mode.`;
  }
  if (isScratch) {
    return gt`Applies to threads without a project. Saved on this device.`;
  }
  if (checkoutCount > 1) {
    return gt`Applies to all checkouts in this project group when you open their threads. Saved on this device.`;
  }
  if (hasOverride && isShownProject) {
    return gt`Applied while you're in this project's threads. Saved on this device.`;
  }
  return gt`Applies when you open this project's threads. Saved on this device.`;
}

// Project theme overrides are saved locally on this device, so they stay editable without project write access.
function ProjectThemeSettingRow({
  group,
  allMembers,
}: {
  readonly group: SidebarProjectSnapshot;
  readonly allMembers: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { resolvedTheme } = useTheme();
  const themeCards = useThemeCards();
  const globalSummary = useGlobalThemeSummary();
  const { shownTarget } = useShownThreadRouteTarget();
  const { projectRef: shownProjectRef } = useShownThreadProjectRef(shownTarget);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const {
    keys: themeKeys,
    override: overrideEntry,
    description: overrideDescription,
  } = useProjectThemeState({
    members: allMembers,
    fallbackProject: group,
    preferredProjectRef: shownProjectRef,
  });

  const isShownProject =
    shownProjectRef !== null &&
    allMembers.some(
      (member) =>
        member.environmentId === shownProjectRef.environmentId &&
        member.id === shownProjectRef.projectId,
    );

  const selectedValue =
    overrideDescription.kind === "inherited"
      ? GLOBAL_DEFAULT_THEME_VALUE
      : overrideDescription.kind === "stock"
        ? STANDARD_THEME_VALUE
        : overrideDescription.themeId;

  const options: ProjectThemeOption[] = [
    {
      value: GLOBAL_DEFAULT_THEME_VALUE,
      label: gt`Global default`,
      secondary: globalSummary.label,
      previews: globalSummary.previews,
    },
    ...themeCards.map((card): ProjectThemeOption => {
      const secondary =
        card.previews.length === 1
          ? card.previews[0]!.mode === "light"
            ? gt`For light mode`
            : gt`For dark mode`
          : undefined;
      return {
        value: card.id === null ? STANDARD_THEME_VALUE : card.id,
        label: card.label,
        ...(secondary ? { secondary } : {}),
        previews: card.previews,
      };
    }),
  ];

  const needle = foldSearchQuery(query);
  const filteredOptions =
    needle.length === 0
      ? options
      : options.filter((option) => {
          const searchableId = option.value.startsWith("__") ? "" : option.value;
          return foldSearchQuery(
            `${option.label} ${option.secondary ?? ""} ${searchableId}`,
          ).includes(needle);
        });

  const globalOptions = filteredOptions.filter(
    (option) => option.value === GLOBAL_DEFAULT_THEME_VALUE,
  );
  const themeOptions = filteredOptions.filter(
    (option) => option.value !== GLOBAL_DEFAULT_THEME_VALUE,
  );
  const optionGroups: ReadonlyArray<ProjectThemeOptionGroup> = [
    ...(globalOptions.length > 0 ? [{ value: "global" as const, items: globalOptions }] : []),
    ...(themeOptions.length > 0 ? [{ value: "themes" as const, items: themeOptions }] : []),
  ];
  const allOptionGroups: ReadonlyArray<ProjectThemeOptionGroup> = [
    { value: "global", items: options.slice(0, 1) },
    { value: "themes", items: options.slice(1) },
  ];

  const selectedOption = options.find((option) => option.value === selectedValue) ?? null;

  const triggerPreviews: ReadonlyArray<GlobalThemeOwnerPreview> =
    overrideEntry === null
      ? globalSummary.previews
      : overrideDescription.kind === "stock"
        ? STANDARD_THEME_CARDS[0]!.previews
        : overrideDescription.kind === "theme"
          ? getThemeCardDefinition(overrideDescription.definition).previews
          : [];

  const triggerLabel =
    overrideDescription.kind === "inherited"
      ? gt`Global default`
      : overrideDescription.kind === "unavailable"
        ? gt`${{ label: overrideDescription.label }} (unavailable)`
        : overrideDescription.label;

  const description = describeProjectThemeSetting(
    {
      overrideDescription,
      isScratch: group.isScratch,
      checkoutCount: allMembers.length,
      hasOverride: overrideEntry !== null,
      isShownProject,
    },
    gt,
  );

  const projectDisplayName = formatProjectThemeDisplayName(group, gt`No project`);

  const handleSelectOption = (option: ProjectThemeOption) => {
    if (option.value === GLOBAL_DEFAULT_THEME_VALUE) {
      if (overrideEntry === null) return;
      resetProjectThemeOverrideWithUndo({
        projectKeys: themeKeys,
        projectName: projectDisplayName,
      });
      return;
    }
    applyProjectThemeOverrideWithFeedback({
      projectKeys: themeKeys,
      projectName: projectDisplayName,
      themeId: option.value === STANDARD_THEME_VALUE ? "system" : option.value,
      themeLabel: option.label,
      modes: option.previews.map((preview) => preview.mode),
      resolvedAppearance: resolvedTheme,
    });
  };

  return (
    <SettingsRow
      id={searchableSetting("project-theme").id}
      title={gt`Theme`}
      description={description}
      resetAction={
        overrideEntry !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset project theme to global default`}
            onClick={() => {
              resetProjectThemeOverrideWithUndo({
                projectKeys: themeKeys,
                projectName: projectDisplayName,
              });
            }}
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-64">
          <Combobox
            items={allOptionGroups}
            filteredItems={optionGroups}
            filter={null}
            autoHighlight
            open={open}
            itemToStringLabel={(option) => option.label}
            isItemEqualToValue={(left, right) => left.value === right.value}
            value={selectedOption}
            onOpenChange={(nextOpen) => {
              setOpen(nextOpen);
              if (!nextOpen) setQuery("");
            }}
            onValueChange={(nextOption) => {
              if (nextOption) handleSelectOption(nextOption);
            }}
          >
            <ComboboxTrigger aria-label={gt`Project theme`} render={<SelectButton size="sm" />}>
              <span className="flex min-w-0 items-center gap-2">
                {triggerPreviews.length > 0 ? (
                  <ThemePreviewSwatchPair previews={triggerPreviews} alignSlots={false} />
                ) : (
                  <PaletteIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 truncate">{triggerLabel}</span>
              </span>
            </ComboboxTrigger>
            <ComboboxPopup align="end" className="w-72 max-w-[calc(100vw-1rem)]">
              <ComboboxSearchInput
                aria-label={gt`Search themes`}
                placeholder={gt`Search themes...`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <ComboboxEmpty>
                <T>No themes found.</T>
              </ComboboxEmpty>
              <ComboboxList>
                {(optionGroup: ProjectThemeOptionGroup) => (
                  <ComboboxGroup
                    key={optionGroup.value}
                    items={optionGroup.items}
                    separated={optionGroup.value === "themes" && globalOptions.length > 0}
                  >
                    <ComboboxCollection>
                      {(option: ProjectThemeOption) => (
                        <ComboboxItem key={option.value} value={option} selectedFill={false}>
                          <PickerRowContent
                            title={<span className="truncate">{option.label}</span>}
                            description={
                              option.secondary ? (
                                <span className="truncate text-xs text-muted-foreground">
                                  {option.secondary}
                                </span>
                              ) : undefined
                            }
                          />
                          <span className="flex shrink-0 items-center gap-2">
                            <ThemePreviewSwatchPair previews={option.previews} />
                            <span className="flex w-3.5 shrink-0 items-center justify-center">
                              {option.value === selectedValue ? (
                                <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                              ) : null}
                            </span>
                          </span>
                        </ComboboxItem>
                      )}
                    </ComboboxCollection>
                  </ComboboxGroup>
                )}
              </ComboboxList>
            </ComboboxPopup>
          </Combobox>
        </div>
      }
    />
  );
}

function isGroupingSelection(value: unknown): value is SidebarProjectGroupingMode | "inherit" {
  return (
    value === "inherit" ||
    value === "repository" ||
    value === "repository_path" ||
    value === "separate"
  );
}

// Grouping overrides are client settings, so they stay editable without project write access.
function CheckoutGroupingSelect({ member }: { member: SidebarProjectGroupMember }) {
  const gt = useGT();
  const m = useMessages();
  const overrideKey = derivePhysicalProjectKey(member);
  const globalMode = useClientSettings((settings) => settings.sidebarProjectGroupingMode);
  const selection = useClientSettings(
    (settings) => settings.sidebarProjectGroupingOverrides?.[overrideKey] ?? "inherit",
  );
  return (
    <Select
      value={selection}
      onValueChange={(value) => {
        if (!isGroupingSelection(value)) return;
        persistClientSettingsUpdate((current) => ({
          ...current,
          sidebarProjectGroupingOverrides: withProjectGroupingOverride(
            current.sidebarProjectGroupingOverrides,
            overrideKey,
            value,
          ),
        })).catch((error) => {
          console.error("Failed to save checkout grouping rule", error);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not save grouping rule`,
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
                  : gt`An error occurred.`,
            }),
          );
        });
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={gt`Grouping rule for ${{ path: member.workspaceRoot }} on ${{
          environment: member.environmentLabel
            ? `${member.environmentLabel} (${member.environmentId})`
            : member.environmentId,
        }}`}
      >
        <SelectValue>
          {selection === "inherit"
            ? gt`Default (${{ mode: m(PROJECT_GROUPING_MODE_LABELS[globalMode]) }})`
            : m(PROJECT_GROUPING_MODE_LABELS[selection])}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem hideIndicator value="inherit">
          <T>Use global default</T>
        </SelectItem>
        <SelectItem hideIndicator value="repository">
          {m(PROJECT_GROUPING_MODE_LABELS.repository)}
        </SelectItem>
        <SelectItem hideIndicator value="repository_path">
          {m(PROJECT_GROUPING_MODE_LABELS.repository_path)}
        </SelectItem>
        <SelectItem hideIndicator value="separate">
          {m(PROJECT_GROUPING_MODE_LABELS.separate)}
        </SelectItem>
      </SelectPopup>
    </Select>
  );
}

export type ProjectSettingsCategory = "general" | "source-control" | "project";

interface ProjectSelection {
  readonly key: string;
  readonly environmentId: EnvironmentId | null;
  readonly checkoutKey: string | null;
  readonly memberKeys: ReadonlyArray<string>;
}

function sameProjectSelection(a: ProjectSelection | null, b: ProjectSelection): boolean {
  return (
    a !== null &&
    a.key === b.key &&
    a.environmentId === b.environmentId &&
    a.checkoutKey === b.checkoutKey &&
    a.memberKeys.length === b.memberKeys.length &&
    a.memberKeys.every((key, index) => key === b.memberKeys[index])
  );
}

export function ProjectSettingsPanel({
  projectKey,
  environmentId = null,
  checkoutKey = null,
  unavailable,
}: {
  projectKey: string;
  environmentId?: EnvironmentId | null;
  checkoutKey?: string | null;
  unavailable?: ReactNode;
}) {
  const gt = useGT();
  const groups = useSettingsProjectGroups();
  const pathname = useLocation({ select: (location) => location.pathname });

  const selected = groups.find((group) => group.projectKey === projectKey) ?? null;
  const members =
    selected?.memberProjects.filter(
      (member) =>
        (environmentId === null || member.environmentId === environmentId) &&
        (checkoutKey === null || member.physicalProjectKey === checkoutKey),
    ) ?? [];

  // Retain group members so grouping-rule changes can follow the project to its new group.
  const [lastSelection, setLastSelection] = useState<ProjectSelection | null>(null);
  if (selected && members.length > 0) {
    const current: ProjectSelection = {
      key: selected.projectKey,
      environmentId,
      checkoutKey,
      memberKeys: members.map((member) => member.physicalProjectKey),
    };
    if (!sameProjectSelection(lastSelection, current)) setLastSelection(current);
  }

  const successor =
    members.length === 0 &&
    lastSelection?.key === projectKey &&
    lastSelection.environmentId === environmentId &&
    lastSelection.checkoutKey === checkoutKey
      ? groups.find((group) =>
          group.memberProjects.some((member) =>
            lastSelection.memberKeys.includes(member.physicalProjectKey),
          ),
        )
      : undefined;
  if (successor) {
    return (
      <Navigate
        to={pathname}
        search={{
          project: successor.projectKey,
          machine: environmentId ?? undefined,
          checkout: checkoutKey ?? undefined,
        }}
        replace
        hashScrollIntoView={false}
      />
    );
  }

  if ((!selected || members.length === 0) && unavailable != null) return unavailable;

  if (!selected) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
        {groups.length === 0
          ? gt`Add a project from the sidebar to configure it here.`
          : gt`This project is no longer available.`}
      </div>
    );
  }
  if (members.length === 0)
    return (
      <p className="p-8 text-sm text-muted-foreground">
        <T>This checkout is no longer available in the selected project and environment.</T>
      </p>
    );
  const scopedGroup = scopeProjectSettingsGroup(selected, members);
  return (
    <ProjectDetail
      key={`${selected.projectKey}:${environmentId ?? "all"}:${checkoutKey ?? "all"}`}
      group={scopedGroup}
      allMembers={selected.memberProjects}
      hasOtherMembers={members.length < selected.memberProjects.length}
    />
  );
}

function ProjectDetail({
  group,
  allMembers,
  hasOtherMembers,
}: {
  group: SidebarProjectSnapshot;
  /** Pin and archive belong to the whole project, even when one machine is picked. */
  allMembers: ReadonlyArray<SidebarProjectGroupMember>;
  hasOtherMembers: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate({ from: "/settings" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const editableIds = useEnvironmentsWithScope(allMembers, AuthOrchestrationOperateScope);
  const canEditGroup = group.memberProjects.every((member) =>
    editableIds.has(member.environmentId),
  );
  const filePickerProject =
    group.memberProjects.find(
      (member) => environmentById.get(member.environmentId)?.serverConfig != null,
    ) ?? group.memberProjects[0]!;
  const threads = useThreadShells();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const projectNameEditedRef = useRef(false);

  const faviconPath = group.faviconPath ?? null;
  const projectIcon = group.projectIcon ?? null;
  const pickProjectFavicon =
    typeof window !== "undefined" &&
    group.memberProjects.every(
      (member) =>
        member.environmentId === primaryEnvironmentId &&
        canPickExternalProjectFavicon(member.workspaceRoot, navigator.platform),
    )
      ? window.desktopBridge?.pickProjectFavicon
      : undefined;

  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const updateAllMembers = (
    input: ProjectGroupUpdate | ((member: SidebarProjectGroupMember) => ProjectGroupUpdate),
    failureTitle: string,
  ) => updateProjectGroup(group.memberProjects, input, failureTitle);
  const canOrganize =
    allMembers.every((member) => editableIds.has(member.environmentId)) &&
    canOrganizeProjectGroup(allMembers);
  const [isOrganizing, setIsOrganizing] = useState(false);
  const organize = async (input: ProjectGroupUpdate, failureTitle: string) => {
    setIsOrganizing(true);
    await updateProjectGroup(allMembers, input, failureTitle);
    setIsOrganizing(false);
  };

  const renameGroup = async (input: HTMLInputElement, wasEdited: boolean) => {
    const title = input.value.trim();
    if (!title) {
      input.value = group.displayName;
      toastManager.add({ type: "warning", title: gt`Project title cannot be empty` });
      return;
    }
    if (!projectGroupTitleNeedsUpdate(group.memberProjects, title, wasEdited)) return;
    await updateAllMembers({ title }, gt`Failed to rename project`);
  };

  const [faviconPickerOpen, setFaviconPickerOpen] = useComposerMenuState(!canEditGroup);
  const [iconPickerOpen, setIconPickerOpen] = useComposerMenuState(!canEditGroup);
  const [isSavingFavicon, setIsSavingFavicon] = useState(false);
  const savingFaviconRef = useRef(false);
  const setProjectIcon = async (input: Parameters<typeof updateAllMembers>[0]) => {
    if (savingFaviconRef.current) return;
    savingFaviconRef.current = true;
    setIsSavingFavicon(true);
    await updateAllMembers(input, gt`Failed to update project icon`);
    for (const member of group.memberProjects) {
      const update = typeof input === "function" ? input(member) : input;
      if (update.faviconPath === undefined || update.projectIcon) continue;
      refreshProjectFaviconUrl({
        environmentId: member.environmentId,
        cwd: member.workspaceRoot,
        faviconPath: update.faviconPath,
      });
    }
    savingFaviconRef.current = false;
    setIsSavingFavicon(false);
  };

  const hasMultipleCheckouts = group.memberProjects.length > 1;
  const canResetScratchTitle =
    group.memberProjects.every((member) => member.isScratch) &&
    group.memberProjects.some((member) => member.title !== SCRATCH_PROJECT_TITLE);

  const removeMembers = async (members: ReadonlyArray<SidebarProjectGroupMember>) => {
    if (checkProjectAccess(members, gt`Failed to remove project`)) return;
    const api = readLocalApi();
    if (!api) return;

    const { projectThreads, isWholeGroup, confirmationMessage } = planProjectRemoval(
      {
        members,
        groupMemberCount: group.memberProjects.length,
        hasOtherMembers,
        displayName: group.displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
      },
      resolveMessage,
    );
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    if (checkProjectAccess(members, gt`Failed to remove project`)) return;

    const draftStore = useComposerDraftStore.getState();
    const remainingMembers = allMembers.filter(
      (candidate) =>
        !members.some(
          (member) =>
            member.environmentId === candidate.environmentId && member.id === candidate.id,
        ),
    );
    const remainingMember = remainingMembers[0];
    for (const [index, member] of members.entries()) {
      if (checkProjectAccess([member], gt`Failed to remove project`)) return;
      const memberThreads = projectThreads.filter(
        (thread) => thread.environmentId === member.environmentId && thread.projectId === member.id,
      );
      const result = mapAtomCommandResult(
        await deleteProject({
          environmentId: member.environmentId,
          input: {
            projectId: member.id,
            force: true,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        reportProjectFailure(gt`Failed to remove "${{ title: member.title }}"`, result);
        return;
      }
      const projectRef = scopeProjectRef(member.environmentId, member.id);
      await waitForProjectRemoval(projectRef);
      releaseProjectDraftUploads(
        projectRef,
        memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
      );
      // A checkout holds its ordinary draft plus one draft per thread group; move them all.
      if (remainingMember) {
        const drafts = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey);
        for (const [draftId, draft] of drafts) {
          if (draft.environmentId !== member.environmentId || draft.projectId !== member.id) {
            continue;
          }
          if (draft.promotedTo) continue;
          draftStore.setDraftThreadContext(DraftId.make(draftId), {
            projectRef: scopeProjectRef(remainingMember.environmentId, remainingMember.id),
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
        }
      }
      draftStore.clearProjectDraftThreadId(projectRef);
      // Include not-yet-deleted checkouts in this loop so a later deletion failure keeps the theme.
      const survivingSiblingKeys = [...remainingMembers, ...members.slice(index + 1)]
        .filter((candidate) => !candidate.isScratch)
        .map(derivePhysicalProjectKey);
      if (
        !member.isScratch &&
        !clearRemovedProjectThemeKey(derivePhysicalProjectKey(member), survivingSiblingKeys)
      ) {
        notifyThemeSaveFailure();
      }
    }

    if (
      isWholeGroup &&
      !hasOtherMembers &&
      group.isScratch &&
      readProjects().every((project) => !project.isScratch) &&
      !clearProjectThemeOverride([SCRATCH_PROJECT_THEME_KEY])
    ) {
      notifyThemeSaveFailure();
    }
    if (isWholeGroup && !hasOtherMembers) {
      void navigate({
        to: "/settings/projects",
        search: ({ machine }) => ({ project: undefined, machine, checkout: undefined }),
        replace: true,
      });
    }
  };

  const checkoutsByEnvironment = new Map<EnvironmentId, SidebarProjectGroupMember[]>();
  for (const member of group.memberProjects) {
    const members = checkoutsByEnvironment.get(member.environmentId);
    if (members) members.push(member);
    else checkoutsByEnvironment.set(member.environmentId, [member]);
  }
  // A lone checkout is removed from the Danger section, but it still needs its grouping
  // rule here so "Keep separate" can be undone.
  const checkoutControls = (member: SidebarProjectGroupMember) => (
    <div className="flex w-full min-w-0 items-center gap-2 @min-[32rem]/settings-row:w-auto">
      <div className="min-w-0 flex-1 @min-[32rem]/settings-row:w-72 @min-[32rem]/settings-row:flex-none">
        <CheckoutGroupingSelect member={member} />
      </div>
      {hasMultipleCheckouts ? (
        <Button
          size="sm"
          variant="outline"
          disabled={!editableIds.has(member.environmentId)}
          onClick={() => void removeMembers([member])}
          aria-label={gt`Remove checkout ${{ path: member.workspaceRoot }}`}
        >
          {gt({ context: "verb, removes a checkout" })`Remove`}
        </Button>
      ) : null}
    </div>
  );
  const checkoutChoices = (
    <SettingsSection title={gt`Checkouts`}>
      <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
        <T>
          Grouping rule decides how each checkout joins project groups in the sidebar. Changing it
          can move a checkout to a different project.
        </T>
      </p>
      {Array.from(checkoutsByEnvironment, ([environmentId, members]) => {
        if (checkoutsByEnvironment.size === 1) {
          return members.map((member) => (
            <SettingsRow
              key={member.physicalProjectKey}
              title={member.environmentLabel ?? gt`Environment`}
              description={member.workspaceRoot}
              control={checkoutControls(member)}
            />
          ));
        }
        const firstMember = members[0]!;
        const hasMultiple = members.length > 1;
        const environment = environmentById.get(environmentId);
        const labels = environment
          ? settingsScopeEnvironmentLabels(environment, environments)
          : {
              primary: firstMember.environmentLabel ?? gt`Environment`,
              secondary: environmentId,
            };
        return (
          <SettingsRow
            key={environmentId}
            title={labels.primary}
            description={
              <>
                {labels.secondary ? (
                  <span className="block truncate">{labels.secondary}</span>
                ) : null}
                {!hasMultiple ? (
                  <SharedTooltipTrigger
                    render={<span className="block truncate" />}
                    label={<TooltipPath>{firstMember.workspaceRoot}</TooltipPath>}
                  >
                    {firstMember.workspaceRoot}
                  </SharedTooltipTrigger>
                ) : null}
              </>
            }
            control={hasMultiple ? undefined : checkoutControls(firstMember)}
          >
            {hasMultiple ? (
              <div className="space-y-3 pb-2 pt-1">
                {members.map((member) => (
                  <div
                    key={member.physicalProjectKey}
                    className="flex min-w-0 flex-col gap-1.5 @min-[36rem]/settings-row:flex-row @min-[36rem]/settings-row:items-center @min-[36rem]/settings-row:justify-between @min-[36rem]/settings-row:gap-3"
                  >
                    <SharedTooltipTrigger
                      render={
                        <span className="min-w-0 max-w-full truncate text-xs text-muted-foreground/80" />
                      }
                      label={<TooltipPath>{member.workspaceRoot}</TooltipPath>}
                    >
                      {member.workspaceRoot}
                    </SharedTooltipTrigger>
                    <div className="shrink-0">{checkoutControls(member)}</div>
                  </div>
                ))}
              </div>
            ) : null}
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );

  return (
    <>
      <SettingsPageContainer className="gap-6">
        <Alert variant="info">
          <InfoIcon aria-hidden />
          <AlertDescription>
            <T>
              Can't find a setting? Keep this project picked above and hop to any other settings
              page.
            </T>
          </AlertDescription>
        </Alert>
        <SettingsSection id="project-overview" title={gt`Project`} hideTitle>
          {!canEditGroup ? (
            <p className="px-3 py-2 text-sm text-muted-foreground sm:px-4">
              {group.memberProjects.length > 1
                ? gt`Shared settings require permission to change every checkout in this group.`
                : gt`This connection cannot change this project.`}
            </p>
          ) : null}
          <SettingsRow
            title={gt`Name`}
            description={gt`The shared name for this project group in the sidebar and thread lists.`}
            resetAction={
              canResetScratchTitle ? (
                <SettingResetButton
                  ariaLabel={gt`Reset project name to default`}
                  disabled={!canEditGroup}
                  onClick={() =>
                    void updateAllMembers(
                      { title: SCRATCH_PROJECT_TITLE },
                      gt`Failed to rename project`,
                    )
                  }
                />
              ) : null
            }
            control={
              <Input
                key={`${group.projectKey}:${group.displayName}`}
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`Project name`}
                disabled={!canEditGroup}
                defaultValue={group.displayName}
                onChange={() => {
                  projectNameEditedRef.current = true;
                }}
                onBlur={(event) => {
                  const wasEdited = projectNameEditedRef.current;
                  projectNameEditedRef.current = false;
                  void renameGroup(event.currentTarget, wasEdited);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            }
          />
          <SettingsRow
            title={gt`Project icon`}
            description={
              projectIcon?.kind === "lucide"
                ? `${projectIcon.name} · ${projectIcon.color}`
                : projectIcon?.kind === "monogram"
                  ? `${projectIcon.text} · ${projectIcon.color}`
                  : projectIcon?.kind === "emoji"
                    ? projectIcon.emoji
                    : (faviconPath ?? gt`Automatic`)
            }
            resetAction={
              group.memberProjects.some((member) => !hasDefaultProjectIcon(member)) ? (
                <SettingResetButton
                  ariaLabel={gt`Reset project icon to default`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => void setProjectIcon(defaultProjectIcon)}
                />
              ) : null
            }
            control={
              <div className="flex items-center gap-2">
                <ProjectFavicon project={group} className="size-6" />
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  aria-label={gt`Choose a project icon`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => setIconPickerOpen(true)}
                >
                  <T>Choose icon</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  aria-label={gt`Choose a project icon file`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => setFaviconPickerOpen(true)}
                >
                  <T>Choose file</T>
                </Button>
              </div>
            }
          />
          {canOrganize ? (
            <>
              <SettingsRow
                title={gt`Pin`}
                description={gt`Pinned projects come first in project pickers.`}
                control={
                  <Switch
                    checked={group.pinned}
                    disabled={isOrganizing}
                    onCheckedChange={(checked) =>
                      void organize(
                        { pinned: Boolean(checked) },
                        checked ? gt`Failed to pin project` : gt`Failed to unpin project`,
                      )
                    }
                    aria-label={gt`Pin project`}
                  />
                }
              />
              <SettingsRow
                title={gt`Archive`}
                description={
                  group.archived
                    ? gt`Hidden from project pickers. Threads and files are kept.`
                    : gt`Hides the project from project pickers. Threads and files are kept.`
                }
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isOrganizing}
                    onClick={() =>
                      void organize(
                        { archived: !group.archived },
                        group.archived
                          ? gt`Failed to unarchive project`
                          : gt`Failed to archive project`,
                      )
                    }
                  >
                    {group.archived
                      ? gt`Unarchive`
                      : gt({ context: "verb, archives a project" })`Archive`}
                  </Button>
                }
              />
            </>
          ) : null}
        </SettingsSection>
        <SettingsSection title={gt`Appearance`}>
          <ProjectThemeSettingRow group={group} allMembers={allMembers} />
        </SettingsSection>
        <ProjectDefaultsSettings category="project" />
        <ProjectActionsSettings />
        <ProjectRepositoriesSettings members={group.memberProjects} />
        <ProjectWorktreeLayoutSettings members={group.memberProjects} />
        {checkoutChoices}
        <SettingsSection title={gt`Danger`}>
          <SettingsRow
            title={
              hasOtherMembers
                ? gt`Remove checkout`
                : group.memberProjects.length > 1
                  ? gt`Remove this project everywhere`
                  : gt`Remove project`
            }
            description={
              hasOtherMembers
                ? gt`Deletes the selected machine's checkout entries and their threads. Other machines and files on disk are not touched.`
                : group.memberProjects.length > 1
                  ? gt`${plural(
                      { count: group.memberProjects.length },
                      {
                        other: part`Deletes all ${{ count: group.memberProjects.length }} checkout entries and their threads on every machine. Files on disk are not touched.`,
                      },
                    )}`
                  : gt`Deletes the project entry and its threads. Files on disk are not touched.`
            }
            control={
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={!canEditGroup}
                onClick={() => void removeMembers(group.memberProjects)}
              >
                <Trash2Icon />
                {hasOtherMembers
                  ? gt`Remove checkout`
                  : group.memberProjects.length > 1
                    ? gt`Remove all entries`
                    : gt`Remove project`}
              </Button>
            }
          />
        </SettingsSection>
      </SettingsPageContainer>

      <ProjectFaviconPickerDialog
        key={`${filePickerProject.environmentId}:${filePickerProject.workspaceRoot}:${faviconPickerOpen}`}
        cwd={filePickerProject.workspaceRoot}
        environmentId={filePickerProject.environmentId}
        onOpenChange={setFaviconPickerOpen}
        {...(pickProjectFavicon
          ? { onPickExternal: () => pickProjectFavicon(filePickerProject.workspaceRoot) }
          : {})}
        onSelect={(path) => void setProjectIcon({ faviconPath: path, projectIcon: null })}
        open={faviconPickerOpen && canEditGroup}
        projectName={group.displayName}
      />
      {iconPickerOpen && canEditGroup ? (
        <Suspense fallback={null}>
          <ProjectIconPickerDialog
            current={projectIcon}
            projectName={group.title}
            open
            onOpenChange={setIconPickerOpen}
            onSelect={(icon) => void setProjectIcon({ faviconPath: null, projectIcon: icon })}
          />
        </Suspense>
      ) : null}
    </>
  );
}
