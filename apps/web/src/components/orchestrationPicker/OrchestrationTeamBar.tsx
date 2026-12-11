import {
  ChevronDownIcon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { cn } from "~/lib/utils";

import { ComposerControl } from "../chat/ComposerControl";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle as GroupToggle, ToggleGroup } from "../ui/toggle-group";
import {
  COPY,
  deleteTeamLabel,
  roleCountLabel,
  switchTeamLabel,
  type Team,
  TEAM_PROMPT_ID,
  TEAM_PROMPT_TOGGLE_ID,
  TEAM_TRIGGER_ID,
  teamIconOf,
  undoButtonLabel,
  undoLabel,
  undoTooltip,
} from "./orchestrationTeamMock";
import { TeamIcon, TeamIconMenu } from "./OrchestrationTeamIcon";
import { useCloseOnFocusOut } from "./OrchestrationTeamModelMenu";
import {
  activeTeam,
  deleteActiveTeam,
  discardTeamChanges,
  isTeamDirty,
  pendingUndo,
  saveTeam,
  saveTeamAs,
  selectTeam,
  setPickStyle,
  setTeamView,
  teamNameTaken,
  undoTeamAction,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

export const findInPopup = (from: HTMLElement, id: string) =>
  from.closest('[data-slot="popover-popup"]')?.querySelector<HTMLElement>(`#${id}`);

function DirtyDot(props: { label?: string }) {
  return (
    <span
      aria-hidden={props.label ? undefined : true}
      aria-label={props.label}
      role={props.label ? "img" : undefined}
      className="size-1.5 shrink-0 rounded-full bg-warning"
    />
  );
}

function NewTeamForm({
  teams,
  inputRef,
  onDone,
}: {
  teams: ReadonlyArray<Team>;
  inputRef: RefObject<HTMLInputElement | null>;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const errorId = useId();
  const taken = teamNameTaken(teams, name);
  return (
    <form
      className="flex min-w-0 items-center gap-1.5"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        // Escape leaves naming only, not the whole picker.
        event.stopPropagation();
        onDone();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        // The picker sits inside the composer's form, which must not submit a message.
        event.stopPropagation();
        if (!name.trim() || taken) return;
        saveTeamAs(name);
        onDone();
      }}
    >
      <span className="w-36 min-w-0">
        <Input
          ref={inputRef}
          autoFocus
          size="sm"
          spellCheck={false}
          value={name}
          placeholder={COPY.newTeamName}
          aria-label={COPY.newTeamName}
          aria-invalid={taken}
          aria-describedby={taken ? errorId : undefined}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </span>
      {taken ? (
        <span
          id={errorId}
          role="alert"
          className="shrink-0 whitespace-nowrap text-xs text-destructive-foreground"
        >
          {COPY.nameTaken}
        </span>
      ) : null}
      <Button type="submit" size="xs" variant="outline" disabled={!name.trim() || taken}>
        {COPY.save}
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={onDone}>
        {COPY.cancel}
      </Button>
    </form>
  );
}

/**
 * One row from `sm` up: the team menu and its save controls, Undo, then the Prompt switch and pick
 * style pinned to the end. Below `sm`, Undo and the switches always take a second row, so a team
 * turning dirty or offering Undo never moves the roles below.
 */
export function OrchestrationTeamBar() {
  const state = useOrchestrationTeam();
  const team = activeTeam(state);
  const dirty = isTeamDirty(team);
  const pending = pendingUndo(state);
  const focusOut = useCloseOnFocusOut();
  const [naming, setNaming] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const teamTriggerRef = useRef<HTMLButtonElement>(null);
  const closeNaming = () => {
    // The trigger is display:none until this commits, and a hidden element cannot take focus.
    flushSync(() => setNaming(false));
    teamTriggerRef.current?.focus();
  };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/70 px-3 py-2 sm:flex-nowrap">
      <span className="flex min-w-0 items-center gap-1 max-sm:min-h-8">
        <TeamIconMenu config={team.draft} models={state.models} />
        <Menu modal={false} actionsRef={focusOut.actionsRef}>
          {/* Hidden, not unmounted, while naming so the menu can still hand focus to the field. */}
          <span className={cn("flex min-w-0", naming && "hidden")}>
            <MenuTrigger
              id={TEAM_TRIGGER_ID}
              render={
                <ComposerControl
                  ref={teamTriggerRef}
                  size="xs"
                  className="max-w-40 min-w-20 shrink justify-between border-border"
                />
              }
              aria-label={switchTeamLabel(team.draft.name)}
            >
              <span data-composer-control-label className="min-w-0 truncate text-foreground">
                {team.draft.name}
              </span>
              <ChevronDownIcon data-composer-control-chevron className="size-3 opacity-60" />
            </MenuTrigger>
          </span>
          <MenuPopup
            align="start"
            className="w-72"
            data-model-picker-option-menu
            {...composerFloatingLayerProps}
            onBlur={focusOut.onBlur}
            // Save as new team closes the menu into the name field, not back onto the trigger.
            finalFocus={() => nameInputRef.current ?? true}
          >
            {/* The radio group is a labelled group itself, so the label goes inside it. */}
            <MenuRadioGroup value={team.id} onValueChange={(id: string) => selectTeam(id)}>
              <MenuGroupLabel>{COPY.teamsGroup}</MenuGroupLabel>
              {state.teams.map((entry) => (
                <MenuRadioItem key={entry.id} value={entry.id} closeOnClick>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <TeamIcon {...teamIconOf(entry.draft, state.models)} />
                    <span className="min-w-0 truncate">{entry.draft.name}</span>
                    {isTeamDirty(entry) ? <DirtyDot label={COPY.unsavedChanges} /> : null}
                    <MenuItemDetail>{roleCountLabel(entry.draft.roles.length)}</MenuItemDetail>
                    <span className="flex w-4 shrink-0 justify-center">
                      <MenuRadioItemIndicator />
                    </span>
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuSeparator />
            <MenuItem onClick={() => setNaming(true)}>
              <PlusIcon />
              {COPY.saveAsNew}
            </MenuItem>
            {dirty ? (
              <MenuItem onClick={discardTeamChanges}>
                <RotateCcwIcon />
                {COPY.discardChanges}
              </MenuItem>
            ) : null}
            {team.builtIn ? null : (
              <MenuItem variant="destructive" onClick={deleteActiveTeam}>
                <Trash2Icon />
                {deleteTeamLabel(team.draft.name)}
              </MenuItem>
            )}
          </MenuPopup>
        </Menu>
        {naming ? (
          <NewTeamForm teams={state.teams} inputRef={nameInputRef} onDone={closeNaming} />
        ) : null}
      </span>
      {naming ? null : dirty ? (
        <>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <DirtyDot />
            <span className={cn("max-sm:sr-only", pending && "sr-only")}>{COPY.modified}</span>
          </span>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              saveTeam();
              // Save unmounts with the change, so focus goes back to the team menu.
              teamTriggerRef.current?.focus();
            }}
          >
            {COPY.save}
          </Button>
        </>
      ) : null}
      {/* Always mounted, so screen readers hear each change to it. */}
      <span role="status" aria-live="polite" className="sr-only">
        {state.status}
      </span>
      <span className="flex items-center gap-2 max-sm:basis-full sm:contents">
        {pending && !naming ? (
          <SharedTooltipTrigger
            label={undoTooltip(pending.kind, pending.team.draft.name)}
            render={
              <Button
                size="xs"
                variant="ghost"
                aria-label={undoButtonLabel(pending.kind, pending.team.draft.name)}
                onClick={(event) => {
                  // Undo reset in the Prompt view keeps editing the prompt it restores.
                  const prompt =
                    pending.kind === "reset"
                      ? findInPopup(event.currentTarget, TEAM_PROMPT_ID)
                      : null;
                  undoTeamAction();
                  (prompt ?? teamTriggerRef.current)?.focus();
                }}
              />
            }
          >
            <Undo2Icon />
            {undoLabel(pending.kind)}
          </SharedTooltipTrigger>
        ) : null}
        <span className="ms-auto flex shrink-0 items-center gap-2">
          <ComposerControl
            id={TEAM_PROMPT_TOGGLE_ID}
            size="xs"
            aria-pressed={state.view === "prompt"}
            onClick={() => setTeamView(state.view === "prompt" ? "roles" : "prompt")}
          >
            <ScrollTextIcon />
            <span data-composer-control-label>{COPY.prompt}</span>
          </ComposerControl>
          {/* Disabled, not removed, in the Prompt view so the Prompt switch stays put. */}
          <ToggleGroup
            aria-label={COPY.pickStyle}
            disabled={state.view === "prompt"}
            value={[state.pickStyle]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "list" || value === "favorites") setPickStyle(value);
            }}
          >
            <SharedTooltipTrigger
              render={<GroupToggle value="list" aria-label={COPY.pickList} />}
              label={COPY.pickList}
            >
              <ListIcon />
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={<GroupToggle value="favorites" aria-label={COPY.pickFavorites} />}
              label={COPY.pickFavorites}
            >
              <LayoutGridIcon />
            </SharedTooltipTrigger>
          </ToggleGroup>
        </span>
      </span>
    </div>
  );
}
