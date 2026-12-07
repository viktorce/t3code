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
  type TeamRole,
} from "./orchestrationTeamMock";
import { ModelIcon, OrchestrationTeamModelMenu } from "./OrchestrationTeamModelMenu";
import {
  FavoriteModels,
  MatrixCell,
  matrixColumns,
  modelsById,
  OtherModelsButton,
  OtherSelectedModels,
} from "./OrchestrationTeamSquares";
import {
  type FavoritesLayout,
  removeRole,
  renameRole,
  setRoleEffort,
  settleRole,
} from "./orchestrationTeamState";

type RowLayout = "list" | FavoritesLayout;

function RoleNameInput(props: { role: TeamRole }) {
  return (
    // Reads as plain text until focused, like the sidebar's inline thread rename.
    <input
      autoFocus={props.role.isNew}
      value={props.role.name}
      dir="auto"
      placeholder={COPY.roleName}
      aria-label={COPY.roleName}
      onChange={(event) => renameRole(props.role.id, event.target.value)}
      onFocus={() => settleRole(props.role.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      className="h-6 w-24 min-w-0 shrink-0 truncate rounded-sm bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-muted-foreground/60 hover:bg-accent/60 focus:bg-background focus:ring-1 focus:ring-inset focus:ring-ring sm:text-xs"
    />
  );
}

function RoleEffortMenu(props: { role: TeamRole; showLabel: boolean }) {
  const level = EFFORT_LEVELS.find((entry) => entry.value === props.role.effort)!;
  return (
    <Menu modal={false}>
      <MenuTrigger
        render={
          <ComposerControl
            size="xs"
            // A fixed width in the list keeps every row's bars in one column.
            className={cn(
              "text-muted-foreground",
              props.showLabel && "w-20 justify-start max-sm:w-auto",
            )}
          />
        }
        aria-label={roleEffortLabel(props.role.name, level.label)}
      >
        <EffortGlyph count={EFFORT_LEVELS.length} filled={level.bars} size="xs" />
        {props.showLabel ? <span className="max-sm:hidden">{level.label}</span> : null}
      </MenuTrigger>
      <MenuPopup align="end" data-model-picker-option-menu {...composerFloatingLayerProps}>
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

function RoleTrailing(props: { role: TeamRole; layout: RowLayout }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-end gap-0.5",
        props.layout === "list" ? "w-26 max-sm:w-13" : "w-13",
      )}
    >
      <RoleEffortMenu role={props.role} showLabel={props.layout === "list"} />
      {/* Hidden until the row is hovered or focused; always shown on touch. */}
      <span className="flex opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100">
        <Button
          variant="ghost-destructive"
          size="icon-micro"
          aria-label={removeRoleLabel(props.role.name)}
          onClick={() => removeRole(props.role.id)}
        >
          <XIcon />
        </Button>
      </span>
    </span>
  );
}

/** A: one chip per role that opens every model. */
function ListModelsChip(props: { role: TeamRole; favorites: ReadonlyArray<string> }) {
  const models = modelsById(props.role.modelIds);
  const names = models.map((model) => model.name).join(", ");
  return (
    <OrchestrationTeamModelMenu
      role={props.role}
      favorites={props.favorites}
      triggerLabel={roleModelsLabel(props.role.name, names)}
      trigger={<ComposerControl size="xs" className="min-w-0 flex-1 justify-start" />}
    >
      {models.length > 0 ? (
        <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
          {models.map((model) => (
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
  layout: RowLayout;
  favorites: ReadonlyArray<string>;
}) {
  const { role, layout, favorites } = props;
  if (layout === "matrix") {
    return (
      <div
        className="group/row grid items-center gap-x-1 rounded-md py-1 hover:bg-accent/40"
        style={matrixColumns(favorites.length)}
      >
        <RoleNameInput role={role} />
        {modelsById(favorites).map((model) => (
          <MatrixCell key={model.id} role={role} model={model} />
        ))}
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          <OtherModelsButton role={role} favorites={favorites} below={false} />
          <OtherSelectedModels role={role} favorites={favorites} below={false} />
        </span>
        <RoleTrailing role={role} layout={layout} />
      </div>
    );
  }
  return (
    <div className="group/row flex min-w-0 items-center gap-1.5 rounded-md py-1 hover:bg-accent/40">
      <RoleNameInput role={role} />
      {layout === "list" ? (
        <ListModelsChip role={role} favorites={favorites} />
      ) : (
        <FavoriteModels role={role} favorites={favorites} below={layout === "squares-below"} />
      )}
      <RoleTrailing role={role} layout={layout} />
    </div>
  );
}
