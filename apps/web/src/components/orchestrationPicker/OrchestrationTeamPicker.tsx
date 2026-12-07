import { LayoutGridIcon, ListIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { useComposerHandleContext } from "../../composerHandleContext";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { COPY, PRESET_LABELS, roleCountLabel, type TeamPreset } from "./orchestrationTeamMock";
import { TeamRoleRow } from "./OrchestrationTeamRows";
import { MatrixHeader } from "./OrchestrationTeamSquares";
import {
  activeOrchestrationTeamSlug,
  addRole,
  favoritesLayout,
  selectPreset,
  setPickStyle,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

const PRESETS = Object.keys(PRESET_LABELS) as TeamPreset[];

function TeamPanel() {
  const team = useOrchestrationTeam();
  const layout = team.pickStyle === "list" ? "list" : favoritesLayout;
  return (
    <>
      {/* The model picker's width; the height follows the roles up to the model list's. */}
      <div className="flex max-h-86.5 w-screen max-w-[34.5rem] flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-3 py-2">
          <Select value={team.preset} onValueChange={(value) => value && selectPreset(value)}>
            <SelectTrigger size="xs" className="w-28" aria-label={COPY.preset}>
              <SelectValue>{PRESET_LABELS[team.preset]}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false} {...composerFloatingLayerProps}>
              {PRESETS.map((preset) => (
                <SelectItem hideIndicator key={preset} value={preset}>
                  {PRESET_LABELS[preset]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <ToggleGroup
            aria-label={COPY.pickStyle}
            className="ms-auto"
            value={[team.pickStyle]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "list" || value === "favorites") setPickStyle(value);
            }}
          >
            <SharedTooltipTrigger
              render={<Toggle value="list" aria-label={COPY.pickList} />}
              label={COPY.pickList}
            >
              <ListIcon />
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={<Toggle value="favorites" aria-label={COPY.pickFavorites} />}
              label={COPY.pickFavorites}
            >
              <LayoutGridIcon />
            </SharedTooltipTrigger>
          </ToggleGroup>
        </div>
        {layout === "matrix" ? <MatrixHeader favorites={team.favorites} /> : null}
        <div
          data-model-picker-content
          // The matrix header reserves the same gutter, so its columns line up with the cells.
          className={cn(
            "min-h-0 flex-1 overflow-y-auto px-3 py-1",
            layout === "matrix" && "[scrollbar-gutter:stable]",
          )}
        >
          {team.roles.map((role) => (
            <TeamRoleRow key={role.id} role={role} layout={layout} favorites={team.favorites} />
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2">
        <Button variant="ghost" size="xs" onClick={addRole}>
          <PlusIcon />
          {COPY.addRole}
        </Button>
        <span className="ms-auto text-xs text-muted-foreground">
          {roleCountLabel(team.roles.length)}
        </span>
      </div>
    </>
  );
}

/**
 * Dev-only `?orchestrationTeam=` exploration: a Model and Team switch at the top of the composer's
 * model picker. Without the flag, or outside the main composer, it renders the picker unchanged.
 */
export function OrchestrationTeamPicker({ children }: { children: ReactNode }) {
  const inComposer = useComposerHandleContext() !== null;
  const [mode, setMode] = useState<"model" | "team">("team");
  if (!inComposer || activeOrchestrationTeamSlug === null) return children;
  return (
    <div className="flex max-h-(--available-height) flex-col *:min-h-0">
      <div className="shrink-0 border-b border-border/70 p-2">
        <ToggleGroup
          aria-label={COPY.pickerMode}
          className="w-full *:flex-1"
          value={[mode]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "model" || value === "team") setMode(value);
          }}
        >
          <Toggle value="model">{COPY.modelMode}</Toggle>
          <Toggle value="team">{COPY.teamMode}</Toggle>
        </ToggleGroup>
      </div>
      {mode === "model" ? children : <TeamPanel />}
    </div>
  );
}
