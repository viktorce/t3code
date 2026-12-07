import { ChevronDownIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { ComposerControl, type ComposerControlSize } from "../chat/ComposerControl";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  DEFAULT_TEAM_PRESET,
  ORCHESTRATION_ROLES,
  ORCHESTRATION_TITLE,
  type OrchestrationRole,
  roleChipLabel,
  roleColumnLabel,
  roleModelLabel,
  TEAM_LABEL,
  TEAM_MODELS,
  TEAM_PRESETS,
} from "./orchestrationPickerMock";

/** Overlapping provider icons, like the model picker's multi-model trigger. */
export function ProviderIconStack({ models }: { models: OrchestrationRole["models"] }) {
  return (
    <span className="flex shrink-0 items-center -space-x-1" aria-hidden="true">
      {models.map((model) => (
        <ProviderInstanceIcon
          key={model.name}
          driverKind={model.driverKind}
          displayName={model.name}
          className="size-3.5 rounded-full bg-(--chat-composer-glass-surface,var(--background)) ring-2 ring-(--chat-composer-glass-surface,var(--background))"
          iconClassName="size-3.5"
        />
      ))}
    </span>
  );
}

/** The team trigger's content: one icon per provider and the preset's name. */
export function OrchestrationTeamLabel() {
  return (
    <>
      <ProviderIconStack models={TEAM_MODELS} />
      <span>{DEFAULT_TEAM_PRESET}</span>
    </>
  );
}

export function OrchestrationModelChip({
  role,
  size = "xs",
  showEffort = true,
  className,
}: {
  role: OrchestrationRole;
  size?: ComposerControlSize;
  showEffort?: boolean;
  className?: string;
}) {
  const label = roleChipLabel(role);
  return (
    <ComposerControl
      size={size}
      className={cn("min-w-0", className)}
      aria-label={label}
      title={label}
    >
      <ProviderIconStack models={role.models} />
      <span data-composer-control-label className="min-w-0 truncate">
        {roleModelLabel(role)}
      </span>
      {showEffort ? <span className="shrink-0 text-muted-foreground">{role.effort}</span> : null}
      <ChevronDownIcon data-composer-control-chevron className="size-3 opacity-60" />
    </ComposerControl>
  );
}

export function TeamPresetSelect({
  size = "xs",
  className = "w-36",
}: {
  size?: "xs" | "sm";
  className?: string;
}) {
  return (
    <Select defaultValue={DEFAULT_TEAM_PRESET}>
      <SelectTrigger size={size} className={className} aria-label={TEAM_LABEL}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {TEAM_PRESETS.map((preset) => (
          <SelectItem key={preset} value={preset}>
            {preset}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** The five roles with their models, as rows for narrow places or columns for wide ones. */
export function OrchestrationPickerPanel({
  layout,
  showHeader = true,
}: {
  layout: "rows" | "columns";
  showHeader?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {showHeader ? (
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span className="truncate text-sm font-medium">{ORCHESTRATION_TITLE}</span>
          <TeamPresetSelect />
        </div>
      ) : null}
      {layout === "rows" ? (
        <div className="flex flex-col gap-1">
          {ORCHESTRATION_ROLES.map((role) => (
            <div key={role.name} className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{role.name}</span>
              <OrchestrationModelChip role={role} />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-5 gap-2">
          {ORCHESTRATION_ROLES.map((role) => (
            <div key={role.name} className="flex min-w-0 flex-col items-start gap-1">
              <span className="max-w-full truncate px-1.75 text-2xs text-muted-foreground">
                {roleColumnLabel(role)}
              </span>
              <OrchestrationModelChip role={role} showEffort={false} className="max-w-full" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
