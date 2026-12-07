import { PlusIcon, XIcon } from "lucide-react";

import { cn } from "~/lib/utils";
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

/** A bordered square with the model's short name under it. */
function SquareBelow(props: {
  model: TeamModel;
  selected: boolean;
  removable?: boolean;
  label: string;
  onClick: () => void;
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
  const others = modelsById(role.modelIds.filter((id) => !favorites.includes(id)));
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
      {modelsById(favorites).map((model) => (
        <SquareBelow
          key={model.id}
          model={model}
          selected={role.modelIds.includes(model.id)}
          label={toggleModelLabel(role.name, model.name)}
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
            className="flex w-10 cursor-pointer flex-col items-center gap-0.5 rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span className="flex size-8 items-center justify-center rounded-md border border-dashed border-border">
          <PlusIcon className="size-4" />
        </span>
        <span className="text-3xs">{COPY.otherColumn}</span>
      </OrchestrationTeamModelMenu>
      {others.map((model) => (
        <SquareBelow
          key={model.id}
          model={model}
          selected
          removable
          label={removeModelLabel(role.name, model.name)}
          onClick={() => toggleRoleModel(role.id, model.id)}
        />
      ))}
    </span>
  );
}
