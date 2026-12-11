import { ArrowLeftIcon, PlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import type { ModelEsque } from "../chat/providerIconUtils";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  COPY,
  orchestratorOf,
  roleCountLabel,
  TEAM_PROMPT_ID,
  TEAM_PROMPT_TOGGLE_ID,
  TEAM_TRIGGER_ID,
  teamModelOf,
} from "./orchestrationTeamMock";
import { findInPopup, OrchestrationTeamBar } from "./OrchestrationTeamBar";
import { OrchestrationTeamPrompt } from "./OrchestrationTeamPrompt";
import { TeamRoleRow } from "./OrchestrationTeamRows";
import {
  activeTeam,
  addRole,
  closeTeamPicker,
  resetTeamPrompt,
  setPickerMode,
  setTeamView,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

export { TeamIcon } from "./OrchestrationTeamIcon";
export { resolveOrchestratorModelSelection } from "./orchestrationTeamMock";
export {
  getTeamDispatch,
  getTeamPreview,
  getTeamTrigger,
  showTeamRoles,
  subscribeTeam,
} from "./orchestrationTeamState";

// The header outlives Model and Team switches, so Undo survives them. Closing the popup drops a
// discard or reset Undo; Undo delete stays.
const closeOnUnmount = (node: HTMLDivElement | null) => (node ? closeTeamPicker : undefined);

/** The team menu, where focus starts when the picker opens in Team mode; null in Model mode. */
export const teamInitialFocus = (popup: HTMLElement | null) =>
  popup?.querySelector<HTMLElement>(`#${TEAM_TRIGGER_ID}`) ?? null;

function TeamPanel() {
  const state = useOrchestrationTeam();
  const team = activeTeam(state);
  const { draft } = team;
  const favorites = state.frozenFavorites ?? state.favorites;
  const effortRoleId = orchestratorOf(draft).id;
  return (
    // The model picker's width and height, so switching views or teams never resizes it.
    <div className="flex h-86.5 min-h-0 w-[min(calc(100vw-1rem),34.5rem)] flex-col">
      <OrchestrationTeamBar />
      {state.view === "prompt" ? (
        <OrchestrationTeamPrompt teamId={team.id} prompt={draft.prompt} />
      ) : (
        <div
          data-model-picker-content
          className="scrollbar-gutter-stable min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-1"
        >
          {draft.roles.map((entry) => (
            <TeamRoleRow
              key={`${team.id}:${entry.id}`}
              role={entry}
              pickStyle={state.pickStyle}
              models={state.models}
              favorites={favorites}
              autoFocus={state.focusRoleId === entry.id}
              effortTarget={entry.id === effortRoleId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Team mode's side of the picker footer, before the permissions menu. */
export function TeamFooterLead() {
  const state = useOrchestrationTeam();
  const team = activeTeam(state);
  if (state.view === "prompt") {
    return (
      <>
        <Button
          key="back"
          variant="ghost"
          size="xs"
          onClick={(event) => {
            setTeamView("roles");
            findInPopup(event.currentTarget, TEAM_PROMPT_TOGGLE_ID)?.focus();
          }}
        >
          <ArrowLeftIcon />
          {COPY.backToRoles}
        </Button>
        <Button
          key="reset"
          variant="ghost"
          size="xs"
          disabled={team.draft.prompt === team.defaultPrompt}
          onClick={(event) => {
            resetTeamPrompt();
            // The button disables itself, and focus must not stay on a disabled button.
            findInPopup(event.currentTarget, TEAM_PROMPT_ID)?.focus();
          }}
        >
          {COPY.resetToDefault}
        </Button>
      </>
    );
  }
  return (
    <>
      <Button key="add" variant="ghost" size="xs" onClick={addRole}>
        <PlusIcon />
        {COPY.addRole}
      </Button>
      <span key="count" className="text-xs text-muted-foreground">
        {roleCountLabel(team.draft.roles.length)}
      </span>
    </>
  );
}

/** A Model and Team switch at the top of the composer's model picker. */
export function OrchestrationTeamPicker(props: {
  entry: ProviderInstanceEntry | null;
  model: ModelEsque | undefined;
  children: ReactNode;
}) {
  const { mode } = useOrchestrationTeam();
  return (
    <>
      <div ref={closeOnUnmount} className="shrink-0 border-b border-border/70 p-2">
        <ToggleGroup
          aria-label={COPY.pickerMode}
          className="w-full *:flex-1"
          value={[mode]}
          onValueChange={(next) => {
            const value = next[0];
            if (value !== "model" && value !== "team") return;
            const picked =
              value === "team" && props.entry && props.model
                ? teamModelOf(props.entry, props.model)
                : null;
            setPickerMode(value, picked);
          }}
        >
          <Toggle value="model">{COPY.modelMode}</Toggle>
          <Toggle value="team">{COPY.teamMode}</Toggle>
        </ToggleGroup>
      </div>
      {mode === "model" ? props.children : <TeamPanel />}
    </>
  );
}
