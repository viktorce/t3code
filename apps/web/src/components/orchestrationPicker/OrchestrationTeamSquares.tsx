import { PlusIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useState } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  addOtherModelLabel,
  COPY,
  removeModelLabel,
  roleSquaresLabel,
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

function moveSquareFocus(event: KeyboardEvent<HTMLSpanElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const squares = [...event.currentTarget.querySelectorAll("button")];
  // Keys pressed in the portaled + Other menu bubble here through React too.
  const index = squares.findIndex((square) => square === document.activeElement);
  if (index < 0) return;
  const step = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
  const target =
    event.key === "ArrowRight"
      ? index + step
      : event.key === "ArrowLeft"
        ? index - step
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? squares.length - 1
            : null;
  if (target === null || !squares[target]) return;
  event.preventDefault();
  squares[target].focus();
}

/** A bordered square with the model's short name under it. */
function SquareBelow(props: {
  model: TeamModel;
  selected: boolean;
  removable?: boolean;
  label: string;
  roving: { tabIndex: number; onFocus: () => void };
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <SharedTooltipTrigger
      label={props.model.name}
      render={
        <button
          type="button"
          aria-pressed={props.removable ? undefined : props.selected}
          aria-label={props.label}
          onClick={props.onClick}
          {...props.roving}
          className="flex w-10 cursor-pointer flex-col items-center gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
    >
      <span
        className={cn(
          "relative flex size-8 items-center justify-center rounded-md border",
          props.selected
            ? "border-primary/70 bg-primary/12"
            : "border-border/70 opacity-60 hover:bg-accent hover:opacity-100",
        )}
      >
        <ModelIcon model={props.model} size="sm" />
        {props.removable ? (
          <span className="absolute -end-1 -top-1 flex size-3.5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground">
            <XIcon className="size-2.5" />
          </span>
        ) : null}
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

/**
 * The favorites as squares, then a `+ Other` square that opens every model, then the role's
 * picked models outside the favorites, each with a badge that says a click removes it.
 */
export function FavoriteModels(props: { role: TeamRole; favorites: ReadonlyArray<string> }) {
  const { role, favorites } = props;
  const favoriteModels = modelsById(favorites);
  const others = modelsById(role.modelIds.filter((id) => !favorites.includes(id)));
  // One Tab stop for the row: the last focused square, kept in range as squares go.
  const [stop, setStop] = useState(0);
  const last = favoriteModels.length + others.length;
  const roving = (index: number) => ({
    tabIndex: index === Math.min(stop, last) ? 0 : -1,
    onFocus: () => setStop(index),
  });
  return (
    <span
      role="toolbar"
      aria-label={roleSquaresLabel(role.name)}
      onKeyDown={moveSquareFocus}
      className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 max-sm:order-last max-sm:basis-full"
    >
      {favoriteModels.map((model, index) => (
        <SquareBelow
          key={model.id}
          model={model}
          selected={role.modelIds.includes(model.id)}
          label={toggleModelLabel(role.name, model.name)}
          roving={roving(index)}
          onClick={() => toggleRoleModel(role.id, model.id)}
        />
      ))}
      {/* Before the picked others, so picking in its menu never moves the menu's anchor. */}
      <OrchestrationTeamModelMenu
        role={role}
        triggerLabel={addOtherModelLabel(role.name)}
        trigger={
          <button
            type="button"
            {...roving(favoriteModels.length)}
            className="flex w-10 cursor-pointer flex-col items-center gap-0.5 rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span className="flex size-8 items-center justify-center rounded-md border border-dashed border-border">
          <PlusIcon className="size-4" />
        </span>
        <span className="text-3xs">{COPY.otherColumn}</span>
      </OrchestrationTeamModelMenu>
      {others.map((model, index) => (
        <SquareBelow
          key={model.id}
          model={model}
          selected
          removable
          label={removeModelLabel(role.name, model.name)}
          roving={roving(favoriteModels.length + 1 + index)}
          onClick={(event) => {
            // The square unmounts, so focus steps back first: to the previous square or + Other.
            const previous = event.currentTarget.previousElementSibling;
            if (previous instanceof HTMLElement) previous.focus();
            toggleRoleModel(role.id, model.id);
          }}
        />
      ))}
    </span>
  );
}
