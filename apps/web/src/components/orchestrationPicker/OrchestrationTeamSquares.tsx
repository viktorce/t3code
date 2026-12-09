import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { PlusIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  changeOtherModelLabel,
  COPY,
  otherModelLabel,
  removeModelLabel,
  roleSquaresLabel,
  type TeamModel,
  type TeamRole,
  toggleModelLabel,
} from "./orchestrationTeamMock";
import { ModelIcon, OrchestrationTeamModelMenu } from "./OrchestrationTeamModelMenu";
import { pickRoleModel } from "./orchestrationTeamState";

export function modelsById(
  models: ReadonlyArray<TeamModel>,
  ids: ReadonlyArray<string>,
): TeamModel[] {
  return ids.flatMap((id) => models.filter((model) => model.id === id));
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

const SQUARE_ROW = "flex flex-wrap items-center gap-x-0.5 gap-y-1.5";

const CURRENT = { "aria-current": "true" } as const;

/**
 * A bordered square with the model's short name under it. Its 48px height is mirrored by
 * `sm:mt-3` and `sm:h-12` in `TeamRoleRow`.
 */
function SquareBelow(props: {
  model: TeamModel;
  selected: boolean;
  label: string;
  /** A toggle's `aria-pressed`, or `aria-current` on the Orchestrator's model. */
  state?: { "aria-pressed": boolean } | { "aria-current": "true" } | undefined;
  /** Shows a badge that says a click removes the model. */
  removable?: boolean;
  /** Makes the square another trigger of this model menu. */
  menu?: MenuPrimitive.Handle<unknown> | undefined;
  roving: { tabIndex: number; onFocus: () => void };
  /** Left out when a click changes nothing, as on the Orchestrator's picked favorite. */
  onClick?: ((event: MouseEvent<HTMLButtonElement>) => void) | undefined;
}) {
  const button = (
    <button
      type="button"
      {...props.state}
      aria-label={props.label}
      onClick={props.onClick}
      {...props.roving}
      className={cn(
        "flex w-10 flex-col items-center gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.onClick || props.menu ? "cursor-pointer" : "cursor-default",
      )}
    />
  );
  return (
    <SharedTooltipTrigger
      label={props.model.name}
      render={props.menu ? <MenuTrigger handle={props.menu} render={button} /> : button}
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
 * The favorites as squares, then a `+ Other` square that opens every model, then on the next
 * row the role's picked models outside the favorites. A click removes one of those, as its
 * badge says; the Orchestrator's one model opens the menu instead, since it can only be replaced.
 */
export function FavoriteModels(props: {
  role: TeamRole;
  models: ReadonlyArray<TeamModel>;
  favorites: ReadonlyArray<string>;
}) {
  const { role, models, favorites } = props;
  const single = role.kind === "orchestrator";
  const [menu] = useState(() => (single ? MenuPrimitive.createHandle() : undefined));
  const rowRef = useRef<HTMLSpanElement>(null);
  const otherRef = useRef<HTMLButtonElement>(null);
  const favoriteModels = modelsById(models, favorites);
  const others = modelsById(
    models,
    role.modelIds.filter((id) => !favorites.includes(id)),
  );
  // One Tab stop for the row: the last focused square, kept in range as squares go. The
  // Orchestrator's starts on its model.
  const [stop, setStop] = useState(() => {
    if (!single) return 0;
    const index = favoriteModels.findIndex((model) => model.id === role.modelIds[0]);
    return index < 0 ? favoriteModels.length + 1 : index;
  });
  const last = favoriteModels.length + others.length;
  const roving = (index: number) => ({
    tabIndex: index === Math.min(stop, last) ? 0 : -1,
    onFocus: () => setStop(index),
  });
  return (
    <span
      ref={rowRef}
      role="toolbar"
      aria-label={roleSquaresLabel(role)}
      onKeyDown={moveSquareFocus}
      className={cn(SQUARE_ROW, "min-w-0 flex-1 max-sm:order-last max-sm:basis-full")}
    >
      {favoriteModels.map((model, index) => {
        const selected = role.modelIds.includes(model.id);
        return (
          <SquareBelow
            key={model.id}
            model={model}
            selected={selected}
            label={toggleModelLabel(role.name, model.name)}
            state={single ? (selected ? CURRENT : undefined) : { "aria-pressed": selected }}
            roving={roving(index)}
            onClick={single && selected ? undefined : () => pickRoleModel(role.id, model.id)}
          />
        );
      })}
      {/* Before the picked others, so picking in its menu never moves the menu's anchor. */}
      <OrchestrationTeamModelMenu
        role={role}
        handle={menu}
        // The Other square can unmount on a pick; + Other never does.
        anchor={single ? otherRef : undefined}
        fallbackFocus={
          single
            ? () => rowRef.current?.querySelector<HTMLElement>('[aria-current="true"]')
            : undefined
        }
        triggerLabel={otherModelLabel(role)}
        trigger={
          <button
            ref={otherRef}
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
      {others[0] ? (
        <span className={cn(SQUARE_ROW, "basis-full")}>
          {single ? (
            // Not keyed by model, so picking another Other model keeps focus on it.
            <SquareBelow
              model={others[0]}
              selected
              label={changeOtherModelLabel(role.name, others[0].name)}
              state={CURRENT}
              menu={menu}
              roving={roving(favoriteModels.length + 1)}
            />
          ) : (
            others.map((model, index) => (
              <SquareBelow
                key={model.id}
                model={model}
                selected
                removable
                label={removeModelLabel(role.name, model.name)}
                roving={roving(favoriteModels.length + 1 + index)}
                onClick={(event) => {
                  // The square unmounts, so focus steps back first: to the previous square or + Other.
                  const previous = event.currentTarget.previousElementSibling ?? otherRef.current;
                  if (previous instanceof HTMLElement) previous.focus();
                  pickRoleModel(role.id, model.id);
                }}
              />
            ))
          )}
        </span>
      ) : null}
    </span>
  );
}
