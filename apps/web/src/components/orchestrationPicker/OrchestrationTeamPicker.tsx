import { ArrowLeftIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { COPY, DEFAULT_TEAM_PROMPT, roleCountLabel } from "./orchestrationTeamMock";
import { OrchestrationTeamBar } from "./OrchestrationTeamBar";
import { OrchestrationTeamPrompt } from "./OrchestrationTeamPrompt";
import { TeamRoleRow } from "./OrchestrationTeamRows";
import {
  activeOrchestrationTeamSlug,
  activeTeam,
  addRole,
  setPickerMode,
  setTeamPrompt,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

/** The active team for the composer trigger while Team mode is on; `null` keeps the stock trigger. */
export function useTeamTrigger(docked: boolean) {
  const inComposer = useComposerHandleContext() !== null;
  const state = useOrchestrationTeam();
  if (!docked || !inComposer || state.mode !== "team") return null;
  return activeTeam(state).draft;
}

function TeamPanel() {
  const state = useOrchestrationTeam();
  const team = activeTeam(state);
  const { draft } = team;
  const [view, setView] = useState<"roles" | "prompt">("roles");
  const favorites = state.frozenFavorites ?? state.favorites;
  return (
    <>
      {/* The model picker's width and height, so switching views or teams never resizes it. */}
      <div className="flex h-86.5 min-h-0 w-screen max-w-[34.5rem] flex-col max-sm:w-full max-sm:max-w-none">
        <OrchestrationTeamBar view={view} onViewChange={setView} />
        {view === "prompt" ? (
          <OrchestrationTeamPrompt teamId={team.id} prompt={draft.prompt} />
        ) : (
          <div
            data-model-picker-content
            className="scrollbar-gutter-stable min-h-0 flex-1 overflow-y-auto px-3 py-1"
          >
            {draft.roles.map((entry) => (
              <TeamRoleRow
                key={entry.id}
                role={entry}
                pickStyle={state.pickStyle}
                favorites={favorites}
                autoFocus={state.focusRoleId === entry.id}
              />
            ))}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2">
        {view === "prompt" ? (
          <>
            <Button variant="ghost" size="xs" onClick={() => setView("roles")}>
              <ArrowLeftIcon />
              {COPY.backToRoles}
            </Button>
            <span className="ms-auto flex">
              <Button
                variant="ghost"
                size="xs"
                disabled={draft.prompt === DEFAULT_TEAM_PROMPT}
                onClick={() => setTeamPrompt(DEFAULT_TEAM_PROMPT)}
              >
                {COPY.resetToDefault}
              </Button>
            </span>
          </>
        ) : (
          <>
            <Button variant="ghost" size="xs" onClick={addRole}>
              <PlusIcon />
              {COPY.addRole}
            </Button>
            <span className="ms-auto text-xs text-muted-foreground">
              {roleCountLabel(draft.roles.length)}
            </span>
          </>
        )}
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
  const { mode } = useOrchestrationTeam();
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
            if (value === "model" || value === "team") setPickerMode(value);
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
