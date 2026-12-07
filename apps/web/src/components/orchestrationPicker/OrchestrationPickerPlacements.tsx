import { UsersRoundIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import { ComposerControl } from "../chat/ComposerControl";
import { useComposerMenuProps } from "../chat/composerEventScope";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import {
  ADDON_ICON_CLASS,
  type CommandPaletteSubmenuItem,
  ITEM_ICON_CLASS,
} from "../CommandPalette.logic";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsRow,
  SettingsSection,
} from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  OrchestrationModelChip,
  OrchestrationPickerPanel,
  OrchestrationTeamLabel,
  ProviderIconStack,
  TeamPresetSelect,
} from "./OrchestrationPickerPanel";
import {
  MODEL_MODE_LABEL,
  ORCHESTRATION_PALETTE_TITLE,
  ORCHESTRATION_ROLES,
  ORCHESTRATION_TITLE,
  PALETTE_ROLES_GROUP,
  PALETTE_TEAM_GROUP,
  PICKER_MODE_LABEL,
  ROLES_LABEL,
  roleSummary,
  TEAM_LABEL,
  TEAM_PRESETS,
  TEAM_SETTING_DESCRIPTION,
} from "./orchestrationPickerMock";
import {
  activeOrchestrationPickerVariant,
  setOrchestrationPickerOpen,
  useOrchestrationPickerVariant,
} from "./orchestrationPickerVariant";

// Side chats clear the composer handle, so only the main thread's composer gets 01 and 02.

/** 01: a team chip beside the composer's model picker. */
export function OrchestrationPickerFooterChip() {
  const inComposer = useComposerHandleContext() !== null;
  const variant = useOrchestrationPickerVariant("01-composer-footer-chip");
  const composerMenuProps = useComposerMenuProps();
  if (!inComposer || !variant) return null;
  return (
    <Popover open={variant.open} onOpenChange={setOrchestrationPickerOpen}>
      <PopoverTrigger render={<ComposerControl />}>
        <OrchestrationTeamLabel />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" width="md" {...composerMenuProps}>
        <OrchestrationPickerPanel layout="rows" />
      </PopoverPopup>
    </Popover>
  );
}

/** 02: a Model and Team switch at the top of the composer's model picker. */
export function OrchestrationPickerModelPopup({ children }: { children: ReactNode }) {
  const inComposer = useComposerHandleContext() !== null;
  const variant = useOrchestrationPickerVariant("02-model-picker-team-mode");
  const [mode, setMode] = useState<"model" | "team">("team");
  if (!inComposer || !variant) return children;
  return (
    <div className="flex flex-col">
      <div className="border-b border-border/70 p-2">
        <ToggleGroup
          aria-label={PICKER_MODE_LABEL}
          className="w-full *:flex-1"
          value={[mode]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "model" || value === "team") setMode(value);
          }}
        >
          <Toggle value="model">{MODEL_MODE_LABEL}</Toggle>
          <Toggle value="team">{TEAM_LABEL}</Toggle>
        </ToggleGroup>
      </div>
      {mode === "model" ? (
        children
      ) : (
        // The model picker's own width and height, so switching never resizes the popup.
        <div className="h-86.5 w-screen max-w-[34.5rem] overflow-y-auto p-4 max-sm:h-auto">
          <OrchestrationPickerPanel layout="rows" />
        </div>
      )}
    </div>
  );
}

/** 03: a team chip in a new thread's context strip, after permissions. */
export function OrchestrationPickerContextChip() {
  const variant = useOrchestrationPickerVariant("03-composer-context-strip");
  const composerMenuProps = useComposerMenuProps();
  if (!variant) return null;
  return (
    <Popover open={variant.open} onOpenChange={setOrchestrationPickerOpen}>
      <PopoverTrigger
        render={<ComposerControl size="xs" className="shrink-0" data-composer-context-control />}
      >
        <OrchestrationTeamLabel />
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="md" {...composerMenuProps}>
        <OrchestrationPickerPanel layout="rows" />
      </PopoverPopup>
    </Popover>
  );
}

/** 04: the roles in columns, above a running thread's composer. */
export function OrchestrationPickerComposerTopBar() {
  const variant = useOrchestrationPickerVariant("04-composer-top-bar");
  if (!variant) return null;
  return (
    <section
      aria-label={ORCHESTRATION_TITLE}
      className="mb-2 rounded-lg border border-border bg-background p-3"
    >
      <OrchestrationPickerPanel layout="columns" />
    </section>
  );
}

/** 05: a team chip at the end of the chat header. */
export function OrchestrationPickerHeaderChip() {
  const variant = useOrchestrationPickerVariant("05-chat-header-chip");
  if (!variant) return null;
  return (
    <div className="ms-2 flex shrink-0 [-webkit-app-region:no-drag]">
      <Popover open={variant.open} onOpenChange={setOrchestrationPickerOpen}>
        <PopoverTrigger render={<Button size="xs" variant="ghost" />}>
          <OrchestrationTeamLabel />
        </PopoverTrigger>
        <PopoverPopup side="bottom" align="end" width="md">
          <OrchestrationPickerPanel layout="rows" />
        </PopoverPopup>
      </Popover>
    </div>
  );
}

/** 06: a section of the thread details panel. */
export function OrchestrationPickerThreadDetailsSection() {
  const variant = useOrchestrationPickerVariant("06-thread-details-section");
  if (!variant) return null;
  return (
    <ThreadDetailsSection
      headingId="thread-details-orchestration"
      title={ORCHESTRATION_TITLE}
      actions={<TeamPresetSelect />}
    >
      <div className="px-2.5">
        <OrchestrationPickerPanel layout="rows" showHeader={false} />
      </div>
    </ThreadDetailsSection>
  );
}

/** 07: the roles in columns under a new thread's centered composer. */
export function OrchestrationPickerDraftHeroPanel() {
  const variant = useOrchestrationPickerVariant("07-draft-hero-panel");
  if (!variant) return null;
  return (
    // Out of flow like the composer's notices, so the centered composer stays put.
    <div className="absolute inset-x-0 top-full flex flex-col gap-1 pt-4 [@media(max-height:34rem)]:static">
      <section
        aria-label={ORCHESTRATION_TITLE}
        className="rounded-lg border border-border bg-background p-3"
      >
        <OrchestrationPickerPanel layout="columns" />
      </section>
    </div>
  );
}

/** 08: defaults for new threads, in Settings > Threads. */
export function OrchestrationPickerSettingsSection() {
  const variant = useOrchestrationPickerVariant("08-settings-threads-section");
  if (!variant) return null;
  return (
    <SettingsSection title={ORCHESTRATION_TITLE}>
      <SettingsRow
        title={TEAM_LABEL}
        description={TEAM_SETTING_DESCRIPTION}
        control={<TeamPresetSelect size="sm" className="w-full sm:w-44" />}
      />
      {ORCHESTRATION_ROLES.map((role) => (
        <SettingsRow
          key={role.name}
          title={role.name}
          description={role.description}
          control={
            <OrchestrationModelChip
              role={role}
              size="sm"
              className={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            />
          }
        />
      ))}
    </SettingsSection>
  );
}

/** 09: an icon in the sidebar footer that opens the picker. */
export function OrchestrationPickerSidebarItem() {
  const variant = useOrchestrationPickerVariant("09-sidebar-footer-popover");
  if (!variant) return null;
  return (
    <SidebarMenuItem className="shrink-0">
      <Popover open={variant.open} onOpenChange={setOrchestrationPickerOpen}>
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={<SidebarMenuButton aria-label={ORCHESTRATION_TITLE} size="icon" />}
            />
          }
          label={ORCHESTRATION_TITLE}
        >
          <UsersRoundIcon />
        </SharedTooltipTrigger>
        <PopoverPopup side="top" align="start" width="md">
          <OrchestrationPickerPanel layout="rows" />
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

/** 10: a command palette submenu with the presets and each role's model. */
export function orchestrationPickerPaletteItems(): CommandPaletteSubmenuItem[] {
  if (activeOrchestrationPickerVariant !== "10-command-palette-submenu") return [];
  const run = async () => {};
  return [
    {
      kind: "submenu",
      value: "action:orchestration-models",
      searchTerms: ["orchestration", "team", "models", "roles", "effort"],
      title: ORCHESTRATION_PALETTE_TITLE,
      icon: <UsersRoundIcon className={ITEM_ICON_CLASS} />,
      addonIcon: <UsersRoundIcon className={ADDON_ICON_CLASS} />,
      groups: [
        {
          value: PALETTE_TEAM_GROUP,
          label: TEAM_LABEL,
          items: TEAM_PRESETS.map((preset) => ({
            kind: "action",
            value: `${PALETTE_TEAM_GROUP}:${preset}`,
            searchTerms: [preset],
            title: preset,
            icon: <UsersRoundIcon className={ITEM_ICON_CLASS} />,
            keepOpen: true,
            run,
          })),
        },
        {
          value: PALETTE_ROLES_GROUP,
          label: ROLES_LABEL,
          items: ORCHESTRATION_ROLES.map((role) => ({
            kind: "action",
            value: `${PALETTE_ROLES_GROUP}:${role.name}`,
            searchTerms: [role.name, ...role.models.map((model) => model.name)],
            title: role.name,
            description: roleSummary(role),
            icon: <ProviderIconStack models={role.models} />,
            keepOpen: true,
            run,
          })),
        },
      ],
    },
  ];
}
