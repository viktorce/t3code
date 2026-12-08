import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { StarIcon } from "lucide-react";
import { type FocusEvent, type ReactElement, type ReactNode, useRef, useState } from "react";

import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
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

// Starring moves nothing while the list is mounted; the hold ends with it, however the menu closes.
const holdWhileMounted = (node: HTMLElement | null) => (node ? holdFavorites() : undefined);

const controlled = (opener: Element | null) => {
  const id = opener?.getAttribute("aria-controls");
  return id ? document.getElementById(id) : null;
};

/**
 * True when focus left a popup for something outside it, its submenus, and its trigger, as a
 * composer shortcut does. Base UI skips its own focus-out dismissal for programmatic focus.
 */
export function focusLeftPopup(event: FocusEvent<HTMLElement>) {
  const popup = event.currentTarget;
  const next = event.relatedTarget;
  // Base UI routes focus through its own guards; the trigger toggles on its own.
  if (
    !(next instanceof Element) ||
    popup.contains(next) ||
    next.hasAttribute("data-base-ui-focus-guard")
  )
    return false;
  // A menu trigger controls the popup's list when it has one, not the popup.
  if (popup.contains(controlled(next.closest("[aria-controls]")))) return false;
  return ![...popup.querySelectorAll("[aria-controls]")].some((opener) =>
    controlled(opener)?.contains(next),
  );
}

/** For a non-modal menu in the picker: closes it when focus leaves it, see `focusLeftPopup`. */
export function useCloseOnFocusOut() {
  const actionsRef = useRef<MenuPrimitive.Root.Actions>(null);
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (focusLeftPopup(event)) actionsRef.current?.close();
  };
  return { actionsRef, onBlur };
}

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

/**
 * Every model, favorites first and then by provider, as checkboxes that stay open for picking
 * several. Edit favorites adds or drops models from the favorite squares everywhere, once the menu
 * closes: groups and squares read the favorites frozen at open, the submenu the live ones.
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
  const focusOut = useCloseOnFocusOut();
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
        actionsRef={focusOut.actionsRef}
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
          onBlur={focusOut.onBlur}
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
            <div ref={holdWhileMounted}>
              {groups.map((group) => (
                <MenuGroup key={group.label}>
                  <MenuGroupLabel>{group.label}</MenuGroupLabel>
                  {group.models.map((model) => (
                    <MenuCheckboxItem
                      key={model.id}
                      checked={props.role.modelIds.includes(model.id)}
                      onCheckedChange={() => toggleRoleModel(props.role.id, model.id)}
                      closeOnClick={false}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ModelIcon model={model} size="sm" />
                        <span className="min-w-0 flex-1 truncate">{model.name}</span>
                      </span>
                    </MenuCheckboxItem>
                  ))}
                </MenuGroup>
              ))}
              {groups.length === 0 ? (
                <div className="px-2 py-1.5 text-sm text-muted-foreground">{COPY.noMatches}</div>
              ) : null}
            </div>
            <MenuSeparator />
            <MenuSub>
              <MenuSubTrigger>
                <StarIcon />
                {COPY.editFavorites}
              </MenuSubTrigger>
              <MenuSubPopup data-model-picker-option-menu {...composerFloatingLayerProps}>
                {TEAM_MODELS.map((model) => (
                  <MenuCheckboxItem
                    key={model.id}
                    checked={favorites.includes(model.id)}
                    closeOnClick={false}
                    onCheckedChange={() => toggleFavorite(model.id)}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <ModelIcon model={model} size="sm" />
                      <span className="truncate">{model.name}</span>
                    </span>
                  </MenuCheckboxItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          </MenuPrimitive.List>
        </MenuPopup>
      </Menu>
    </MenuPrimitive.FilterProvider>
  );
}
