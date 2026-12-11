import { ChevronDownIcon, XIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { ComposerControl } from "../chat/ComposerControl";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { EffortGlyph } from "../chat/EffortGlyph";
import { Button } from "../ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import {
  COPY,
  EFFORT_LEVELS,
  removeRoleLabel,
  roleEffortLabel,
  roleModelsLabel,
  type TeamModel,
  type TeamRole,
} from "./orchestrationTeamMock";
import {
  ModelIcon,
  OrchestrationTeamModelMenu,
  scrollRowIntoView,
  useCloseOnFocusOut,
} from "./OrchestrationTeamModelMenu";
import { FavoriteModels, modelsById } from "./OrchestrationTeamSquares";
import { removeRole, renameRole, setRoleEffort, settleRole } from "./orchestrationTeamState";

const ROLE_NAME_BOX =
  "h-7 w-24 min-w-0 shrink-0 truncate px-1 text-base text-foreground sm:h-6 sm:text-xs";

function RoleNameInput(props: {
  role: TeamRole;
  autoFocus: boolean;
  className?: string | undefined;
}) {
  return (
    // Reads as plain text until focused, like the sidebar's inline thread rename.
    <input
      // Focusing scrolls only the field into view; the row's controls may extend past the field.
      ref={props.autoFocus ? scrollRowIntoView : undefined}
      autoFocus={props.autoFocus}
      value={props.role.name}
      dir="auto"
      spellCheck={false}
      placeholder={COPY.roleName}
      aria-label={COPY.roleName}
      onChange={(event) => renameRole(props.role.id, event.target.value)}
      onFocus={() => settleRole(props.role.id)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        // On to the row's models, not out of the picker.
        event.preventDefault();
        event.currentTarget
          .closest("[data-team-role]")
          ?.querySelector<HTMLElement>('button:not([tabindex="-1"])')
          ?.focus();
      }}
      // 16px text below sm keeps iOS Safari from zooming in on focus.
      className={cn(
        ROLE_NAME_BOX,
        "rounded-sm bg-transparent outline-none placeholder:text-muted-foreground/60 hover:bg-accent/60 focus:bg-background focus:ring-1 focus:ring-inset focus:ring-ring",
        props.className,
      )}
    />
  );
}

function RoleEffortMenu(props: { role: TeamRole }) {
  const level = EFFORT_LEVELS.find((entry) => entry.value === props.role.effort)!;
  const focusOut = useCloseOnFocusOut();
  return (
    <Menu modal={false} actionsRef={focusOut.actionsRef}>
      <MenuTrigger
        render={
          <ComposerControl
            size="xs"
            data-effort-row
            // A fixed width keeps every row's bars in one column.
            className="w-20 justify-start text-muted-foreground max-sm:w-auto max-sm:justify-center pointer-coarse:min-w-11"
          />
        }
        aria-label={roleEffortLabel(props.role.name, level.label)}
      >
        <EffortGlyph count={EFFORT_LEVELS.length} filled={level.bars} size="xs" />
        <span className="max-sm:hidden">{level.label}</span>
      </MenuTrigger>
      <MenuPopup
        align="end"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
        onBlur={focusOut.onBlur}
      >
        <MenuRadioGroup
          value={props.role.effort}
          onValueChange={(next: TeamRole["effort"]) => setRoleEffort(props.role.id, next)}
        >
          {EFFORT_LEVELS.map((entry) => (
            <MenuRadioItem key={entry.value} value={entry.value} closeOnClick>
              <span className="flex items-center gap-3">
                <EffortGlyph count={EFFORT_LEVELS.length} filled={entry.bars} size="xs" />
                <span className="flex-1">{entry.label}</span>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** One chip per role that opens every model. */
function ListModelsChip(props: { role: TeamRole; models: ReadonlyArray<TeamModel> }) {
  const models = modelsById(props.models, props.role.modelIds);
  const names = models.map((model) => model.name).join(", ");
  const providers = models
    .filter(
      (model, index) =>
        models.findIndex((other) => other.providerName === model.providerName) === index,
    )
    .slice(0, 3);
  return (
    <OrchestrationTeamModelMenu
      role={props.role}
      triggerLabel={roleModelsLabel(props.role, names)}
      trigger={<ComposerControl size="xs" className="min-w-0 flex-1 justify-start" />}
    >
      {providers.length > 0 ? (
        <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
          {providers.map((model) => (
            <ModelIcon key={model.id} model={model} size="xs" />
          ))}
        </span>
      ) : null}
      <span
        data-composer-control-label
        className={cn(
          "min-w-0 flex-1 truncate text-start",
          names ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {names || COPY.chooseModels}
      </span>
      <ChevronDownIcon data-composer-control-chevron className="size-3 opacity-60" />
    </OrchestrationTeamModelMenu>
  );
}

export function TeamRoleRow(props: {
  role: TeamRole;
  pickStyle: "favorites" | "list";
  models: ReadonlyArray<TeamModel>;
  favorites: ReadonlyArray<string>;
  autoFocus: boolean;
  /** Where the composer's effort shortcut lands in Team mode. */
  effortTarget: boolean;
}) {
  const { role } = props;
  const squares = props.pickStyle === "favorites";
  // Centered on the first row of 48px squares, however many rows the squares wrap to.
  const nameClassName = squares ? "max-sm:flex-1 sm:mt-3" : "max-sm:w-32";
  return (
    <div
      data-team-role
      // Below sm, the favorite squares take a line of their own under the name.
      className={cn(
        "group/row flex min-w-0 items-center gap-1.5 rounded-md py-1 hover:bg-accent/40",
        squares ? "max-sm:flex-wrap sm:items-start" : "pointer-coarse:min-h-11",
      )}
    >
      {role.kind === "orchestrator" ? (
        // A fixed role: its name lines up with the fields but cannot be edited.
        <span className={cn(ROLE_NAME_BOX, "leading-7 sm:leading-6", nameClassName)}>
          {role.name}
        </span>
      ) : (
        <RoleNameInput role={role} autoFocus={props.autoFocus} className={nameClassName} />
      )}
      {squares ? (
        <FavoriteModels role={role} models={props.models} favorites={props.favorites} />
      ) : (
        <ListModelsChip role={role} models={props.models} />
      )}
      {/* On touch, the gap matches how far Remove's hit box overhangs its icon. */}
      <span
        data-model-picker-effort={props.effortTarget ? "" : undefined}
        className={cn(
          "ms-auto flex w-26 shrink-0 items-center justify-end gap-0.5 max-sm:w-13 pointer-coarse:w-auto pointer-coarse:gap-3",
          squares && "sm:h-12",
        )}
      >
        <RoleEffortMenu role={role} />
        {role.kind === "orchestrator" ? (
          // The Orchestrator cannot be removed; this keeps its effort in the column.
          <span aria-hidden="true" className="size-5 shrink-0" />
        ) : (
          // Hidden until the row is hovered or focused; always shown on touch.
          <span className="flex opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100">
            <Button
              variant="ghost-destructive"
              size="icon-micro"
              aria-label={removeRoleLabel(role.name)}
              onClick={(event) => {
                const row = event.currentTarget.closest("[data-team-role]");
                const neighbor = row?.nextElementSibling ?? row?.previousElementSibling;
                neighbor?.querySelector<HTMLElement>("[data-effort-row]")?.focus();
                removeRole(role.id);
              }}
            >
              <XIcon />
            </Button>
          </span>
        )}
      </span>
    </div>
  );
}
