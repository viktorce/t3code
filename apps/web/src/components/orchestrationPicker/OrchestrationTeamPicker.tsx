import { ArrowLeftIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { COPY, DEFAULT_TEAM_PROMPT, roleCountLabel } from "./orchestrationTeamMock";
import { OrchestrationTeamBar } from "./OrchestrationTeamBar";
import { OrchestrationTeamPrompt, type PromptScope } from "./OrchestrationTeamPrompt";
import { TeamRoleRow } from "./OrchestrationTeamRows";
import {
  activeOrchestrationTeamSlug,
  activeTeam,
  addRole,
  setRolePrompt,
  setTeamPrompt,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

function TeamPanel() {
  const state = useOrchestrationTeam();
  const { draft } = activeTeam(state);
  const [view, setView] = useState<"roles" | "prompt">("roles");
  const [promptScope, setPromptScope] = useState<PromptScope>("team");
  const role = draft.roles.find((entry) => entry.id === promptScope);
  const favorites = state.frozenFavorites ?? state.favorites;
  const defaultPrompt = role ? role.stockPrompt : DEFAULT_TEAM_PROMPT;
  return (
    <>
      {/* The model picker's width and height, so switching views or teams never resizes it. */}
      <div className="flex h-86.5 min-h-0 w-screen max-w-[34.5rem] flex-col max-sm:w-full max-sm:max-w-none">
        <OrchestrationTeamBar view={view} onViewChange={setView} />
        {view === "prompt" ? (
          <OrchestrationTeamPrompt draft={draft} role={role} onScopeChange={setPromptScope} />
        ) : (
          <div data-model-picker-content className="min-h-0 flex-1 overflow-y-auto px-3 py-1">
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
            {defaultPrompt === undefined ? null : (
              <span className="ms-auto">
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={(role ? role.prompt : draft.prompt) === defaultPrompt}
                  onClick={() =>
                    role ? setRolePrompt(role.id, defaultPrompt) : setTeamPrompt(defaultPrompt)
                  }
                >
                  {COPY.resetToDefault}
                </Button>
              </span>
            )}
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
