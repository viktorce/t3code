import { PlusIcon, XIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { cn } from "~/lib/utils";
import { ComposerControl } from "../chat/ComposerControl";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  addOtherModelLabel,
  COPY,
  removeModelLabel,
  TEAM_MODELS,
  type TeamModel,
  type TeamRole,
  toggleModelLabel,
} from "./orchestrationTeamMock";
import { ModelIcon, OrchestrationTeamModelMenu } from "./OrchestrationTeamModelMenu";
import { toggleRoleModel } from "./orchestrationTeamState";

export function modelsById(ids: ReadonlyArray<string>): TeamModel[] {
  return ids.flatMap((id) => TEAM_MODELS.filter((model) => model.id === id));
}

/** Matrix columns: role, one per favorite, other models, then effort and remove. */
export function matrixColumns(favoriteCount: number): CSSProperties {
  return { gridTemplateColumns: `6rem repeat(${favoriteCount}, 2.75rem) minmax(0, 1fr) 3.25rem` };
}

/** B: a bordered square with the model's short name under it. */
function SquareBelow(props: {
  model: TeamModel;
  selected: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      label={props.model.name}
      render={
        <button
          type="button"
          aria-pressed={props.selected}
          aria-label={props.label}
          onClick={props.onClick}
          className="flex w-11 cursor-pointer flex-col items-center gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
    >
      <span
        className={cn(
          "flex size-8 items-center justify-center rounded-md border",
          props.selected
            ? "border-primary/70 bg-primary/12"
            : "border-border/70 opacity-60 hover:bg-accent hover:opacity-100",
        )}
      >
        <ModelIcon model={props.model} size="sm" />
      </span>
      <span
        className={cn(
          "max-w-full truncate text-3xs",
          props.selected ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {props.model.shortName}
      </span>
    </SharedTooltipTrigger>
  );
}

/** C and the matrix: a tile with the model's icon and short name inside it. */
function TileInside(props: {
  model: TeamModel;
  selected: boolean;
  label: string;
  removable?: boolean;
  onClick: () => void;
}) {
  return (
    <ComposerControl
      size="xs"
      aria-pressed={props.selected}
      aria-label={props.label}
      onClick={props.onClick}
      className={props.selected ? "border-primary/50" : "border-border/70"}
    >
      <ModelIcon model={props.model} size="xs" />
      <span data-composer-control-label>{props.model.shortName}</span>
      {props.removable ? <XIcon className="size-3 opacity-60" /> : null}
    </ComposerControl>
  );
}

export function OtherModelsButton(props: {
  role: TeamRole;
  favorites: ReadonlyArray<string>;
  below: boolean;
}) {
  const label = addOtherModelLabel(props.role.name);
  if (props.below) {
    return (
      <OrchestrationTeamModelMenu
        role={props.role}
        favorites={props.favorites}
        triggerLabel={label}
        trigger={
          <button
            type="button"
            className="flex w-11 cursor-pointer flex-col items-center gap-0.5 rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span className="flex size-8 items-center justify-center rounded-md border border-dashed border-border">
          <PlusIcon className="size-4" />
        </span>
        <span className="text-3xs">{COPY.otherColumn}</span>
      </OrchestrationTeamModelMenu>
    );
  }
  return (
    <OrchestrationTeamModelMenu
      role={props.role}
      favorites={props.favorites}
      triggerLabel={label}
      trigger={<ComposerControl size="xs" className="border-dashed border-border" />}
    >
      <PlusIcon className="size-3.5" />
    </OrchestrationTeamModelMenu>
  );
}

/** Selected models outside the favorites, as pressed tiles that remove on click. */
export function OtherSelectedModels(props: {
  role: TeamRole;
  favorites: ReadonlyArray<string>;
  below: boolean;
}) {
  const others = modelsById(props.role.modelIds.filter((id) => !props.favorites.includes(id)));
  return others.map((model) => {
    const label = removeModelLabel(props.role.name, model.name);
    const onClick = () => toggleRoleModel(props.role.id, model.id);
    return props.below ? (
      <SquareBelow key={model.id} model={model} selected label={label} onClick={onClick} />
    ) : (
      <TileInside key={model.id} model={model} selected removable label={label} onClick={onClick} />
    );
  });
}

export function FavoriteModels(props: {
  role: TeamRole;
  favorites: ReadonlyArray<string>;
  below: boolean;
}) {
  const Square = props.below ? SquareBelow : TileInside;
  return (
    <span
      className={cn(
        "flex min-w-0 flex-1 flex-wrap items-center",
        props.below ? "gap-0.5" : "gap-1",
      )}
    >
      {modelsById(props.favorites).map((model) => (
        <Square
          key={model.id}
          model={model}
          selected={props.role.modelIds.includes(model.id)}
          label={toggleModelLabel(props.role.name, model.name)}
          onClick={() => toggleRoleModel(props.role.id, model.id)}
        />
      ))}
      {/* Before the picked others, so picking in its menu never moves the menu's anchor. */}
      <OtherModelsButton role={props.role} favorites={props.favorites} below={props.below} />
      <OtherSelectedModels role={props.role} favorites={props.favorites} below={props.below} />
    </span>
  );
}

/** D: the column header that sits above the scrolling rows. */
export function MatrixHeader(props: { favorites: ReadonlyArray<string> }) {
  return (
    <div
      className="grid shrink-0 items-end gap-x-1 overflow-hidden border-b border-border/70 px-3 pt-2 pb-1 text-3xs text-muted-foreground [scrollbar-gutter:stable]"
      style={matrixColumns(props.favorites.length)}
    >
      <span className="px-1">{COPY.roleColumn}</span>
      {modelsById(props.favorites).map((model) => (
        <span key={model.id} className="flex min-w-0 flex-col items-center gap-0.5">
          <ModelIcon model={model} size="xs" />
          <span className="max-w-full truncate">{model.shortName}</span>
        </span>
      ))}
      <span className="px-1">{COPY.otherColumn}</span>
      <span />
    </div>
  );
}

export function MatrixCell(props: { role: TeamRole; model: TeamModel }) {
  const selected = props.role.modelIds.includes(props.model.id);
  const label = toggleModelLabel(props.role.name, props.model.name);
  return (
    <SharedTooltipTrigger
      label={props.model.name}
      render={
        <button
          type="button"
          aria-pressed={selected}
          aria-label={label}
          onClick={() => toggleRoleModel(props.role.id, props.model.id)}
          className={cn(
            "flex size-6 cursor-pointer items-center justify-center justify-self-center rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            selected ? "border-primary/70 bg-primary/12" : "border-border/60 hover:bg-accent",
          )}
        />
      }
    >
      {selected ? <ModelIcon model={props.model} size="xs" /> : null}
    </SharedTooltipTrigger>
  );
}
