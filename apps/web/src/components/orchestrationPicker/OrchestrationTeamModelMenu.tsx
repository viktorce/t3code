import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { StarIcon } from "lucide-react";
import { type KeyboardEvent, type ReactElement, type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuSearchInput,
  MenuTrigger,
} from "../ui/menu";
import {
  COPY,
  PROVIDER_NAMES,
  TEAM_MODELS,
  type TeamModel,
  type TeamRole,
} from "./orchestrationTeamMock";
import {
  holdFavorites,
  toggleFavorite,
  toggleRoleModel,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

/** Keeps Enter and Space on a nested button from also activating its menu row. */
export const stopRowActivation = (event: KeyboardEvent) => {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
};

// Starring moves nothing while the list is mounted; the hold ends with it, however the menu closes.
const holdWhileMounted = (node: HTMLElement | null) => (node ? holdFavorites() : undefined);

export function ModelIcon(props: { model: TeamModel; size: "sm" | "xs" }) {
  const size = props.size === "sm" ? "size-4" : "size-3.5";
  return (
    <ProviderInstanceIcon
      driverKind={props.model.driverKind}
      displayName={props.model.providerName}
      className={size}
      iconClassName={size}
    />
  );
}

function ModelMenuItem(props: { model: TeamModel; role: TeamRole; isFavorite: boolean }) {
  const { model, role } = props;
  const starLabel = props.isFavorite ? COPY.removeFromFavorites : COPY.addToFavorites;
  return (
    <MenuCheckboxItem
      checked={role.modelIds.includes(model.id)}
      onCheckedChange={() => toggleRoleModel(role.id, model.id)}
      closeOnClick={false}
    >
      <span className="flex min-w-0 items-center gap-2">
        <ModelIcon model={model} size="sm" />
        <span className="min-w-0 flex-1 truncate">{model.name}</span>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={starLabel}
          onClick={(event) => {
            // The star changes favorites only, never the role's models.
            event.stopPropagation();
            toggleFavorite(model.id);
          }}
          onKeyDown={stopRowActivation}
        >
          <StarIcon
            className={cn(
              "size-3.5 sm:size-3",
              props.isFavorite ? "fill-current text-warning" : "opacity-50",
            )}
          />
        </Button>
      </span>
    </MenuCheckboxItem>
  );
}

/**
 * Every model, favorites first and then by provider, as checkboxes that stay open for picking
 * several. Each row's star adds or drops the model from the favorite squares everywhere, once
 * the menu closes: groups and squares read the favorites frozen at open, the stars the live ones.
 */
export function OrchestrationTeamModelMenu(props: {
  role: TeamRole;
  trigger: ReactElement;
  triggerLabel: string;
  children: ReactNode;
}) {
  const { favorites, frozenFavorites } = useOrchestrationTeam();
  const grouped = frozenFavorites ?? favorites;
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const matches = TEAM_MODELS.filter((model) =>
    `${model.name} ${model.shortName} ${model.providerName}`.toLowerCase().includes(needle),
  );
  // Favorites list in starring order, so a newly starred model lands last like its square.
  const favoriteMatches = grouped.flatMap((id) => matches.filter((model) => model.id === id));
  const groups = [
    { label: COPY.favoritesGroup, models: favoriteMatches },
    ...PROVIDER_NAMES.map((provider) => ({
      label: provider,
      models: matches.filter(
        (model) => model.providerName === provider && !grouped.includes(model.id),
      ),
    })),
  ].filter((group) => group.models.length > 0);

  return (
    <MenuPrimitive.FilterProvider filter={null}>
      <Menu
        modal={false}
        onOpenChange={(open) => {
          if (!open) setSearch("");
        }}
      >
        <MenuTrigger render={props.trigger} aria-label={props.triggerLabel}>
          {props.children}
        </MenuTrigger>
        <MenuPopup
          align="start"
          className="w-64"
          data-model-picker-option-menu
          {...composerFloatingLayerProps}
        >
          <MenuSearchInput
            autoFocus
            render={<MenuPrimitive.Input />}
            aria-label={COPY.searchModels}
            placeholder={COPY.searchModels}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          <MenuPrimitive.List>
            <div ref={holdWhileMounted} className="max-h-80 overflow-y-auto">
              {groups.map((group) => (
                <MenuGroup key={group.label}>
                  <MenuGroupLabel>{group.label}</MenuGroupLabel>
                  {group.models.map((model) => (
                    <ModelMenuItem
                      key={model.id}
                      model={model}
                      role={props.role}
                      isFavorite={favorites.includes(model.id)}
                    />
                  ))}
                </MenuGroup>
              ))}
              {groups.length === 0 ? (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">{COPY.noMatches}</p>
              ) : null}
            </div>
          </MenuPrimitive.List>
        </MenuPopup>
      </Menu>
    </MenuPrimitive.FilterProvider>
  );
}
