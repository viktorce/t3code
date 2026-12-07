import {
  ChevronDownIcon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  Trash2Icon,
} from "lucide-react";
import { type RefObject, useRef, useState } from "react";

import { cn } from "~/lib/utils";

import { ComposerControl } from "../chat/ComposerControl";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuGroup,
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
import { Toggle } from "../ui/toggle";
import { Toggle as GroupToggle, ToggleGroup } from "../ui/toggle-group";
import {
  COPY,
  deleteTeamLabel,
  roleCountLabel,
  teamMenuLabel,
  unsavedChangesLabel,
} from "./orchestrationTeamMock";
import { TeamIcon, TeamIconMenu } from "./OrchestrationTeamIcon";
import { stopRowActivation } from "./OrchestrationTeamModelMenu";
import {
  activeTeam,
  deleteTeam,
  discardTeamChanges,
  isTeamDirty,
  saveTeam,
  saveTeamAs,
  selectTeam,
  setPickStyle,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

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
  inputRef,
  onDone,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  return (
    <form
      className="flex min-w-0 items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        // The picker sits inside the composer's form, which must not submit a message.
        event.stopPropagation();
        if (!name.trim()) return;
        saveTeamAs(name);
        onDone();
      }}
    >
      <span className="w-36 min-w-0">
        <Input
          ref={inputRef}
          autoFocus
          size="compact"
          value={name}
          placeholder={COPY.newTeamName}
          aria-label={COPY.newTeamName}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // Escape leaves naming only, not the whole picker.
            event.stopPropagation();
            onDone();
          }}
        />
      </span>
      <Button type="submit" size="xs" disabled={!name.trim()}>
        {COPY.save}
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={onDone}>
        {COPY.cancel}
      </Button>
    </form>
  );
}

/**
 * The team menu and its save controls on the left; the Prompt switch and pick style on the right,
 * in one wrapper so they never move while the left side changes.
 */
export function OrchestrationTeamBar(props: {
  view: "roles" | "prompt";
  onViewChange: (view: "roles" | "prompt") => void;
}) {
  const state = useOrchestrationTeam();
  const team = activeTeam(state);
  const dirty = isTeamDirty(team);
  const [naming, setNaming] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const hasCustom = state.teams.some((entry) => !entry.builtIn);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/70 px-3 py-2 sm:flex-nowrap">
      <span className="flex min-w-0 items-center gap-1">
        <TeamIconMenu config={team.draft} />
        <Menu modal={false}>
          {/* Hidden, not unmounted, while naming so the menu can still hand focus to the field. */}
          <span className={cn("flex min-w-0", naming && "hidden")}>
            <MenuTrigger
              render={<ComposerControl size="xs" className="max-w-40 border-border" />}
              aria-label={teamMenuLabel(team.draft.name)}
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
            // Save as new team closes the menu into the name field, not back onto the trigger.
            finalFocus={() => nameInputRef.current ?? true}
          >
            <MenuGroup>
              <MenuGroupLabel>{COPY.teamsGroup}</MenuGroupLabel>
              <MenuRadioGroup
                value={team.id}
                onValueChange={(id: string) => {
                  selectTeam(id);
                  setNaming(false);
                }}
              >
                {state.teams.map((entry) => (
                  <MenuRadioItem key={entry.id} value={entry.id} closeOnClick>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="flex w-4 shrink-0">
                        <MenuRadioItemIndicator />
                      </span>
                      <TeamIcon config={entry.draft} />
                      <span className="min-w-0 truncate">{entry.draft.name}</span>
                      {isTeamDirty(entry) ? (
                        <DirtyDot label={unsavedChangesLabel(entry.draft.name)} />
                      ) : null}
                      <MenuItemDetail>{roleCountLabel(entry.draft.roles.length)}</MenuItemDetail>
                      {/* Every row keeps the trash slot once any team has one, so counts line up. */}
                      {hasCustom ? (
                        <span className="flex w-7 shrink-0 justify-end sm:w-6">
                          {entry.builtIn ? null : (
                            <span className="flex opacity-60 hover:opacity-100">
                              <Button
                                size="icon-xs"
                                variant="ghost-destructive"
                                aria-label={deleteTeamLabel(entry.draft.name)}
                                onClick={(event) => {
                                  // Deletes the team without selecting it.
                                  event.stopPropagation();
                                  deleteTeam(entry.id);
                                }}
                                onKeyDown={stopRowActivation}
                              >
                                <Trash2Icon />
                              </Button>
                            </span>
                          )}
                        </span>
                      ) : null}
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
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
          </MenuPopup>
        </Menu>
      </span>
      {naming ? (
        <NewTeamForm inputRef={nameInputRef} onDone={() => setNaming(false)} />
      ) : dirty ? (
        <>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <DirtyDot />
            <span className="max-sm:sr-only">{COPY.modified}</span>
          </span>
          <Button size="xs" variant="outline" onClick={saveTeam}>
            {COPY.save}
          </Button>
        </>
      ) : null}
      <span className="ms-auto flex items-center gap-2">
        <Toggle
          size="xs"
          pressed={props.view === "prompt"}
          onPressedChange={(pressed) => props.onViewChange(pressed ? "prompt" : "roles")}
        >
          <ScrollTextIcon />
          {COPY.prompt}
        </Toggle>
        {/* Hidden, not removed, in the Prompt view so the Prompt switch stays put. */}
        <span className={cn("flex", props.view === "prompt" && "invisible")}>
          <ToggleGroup
            aria-label={COPY.pickStyle}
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
