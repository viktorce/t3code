import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { StarIcon } from "lucide-react";
import {
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSearchInput,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { COPY, roleSquaresLabel, type TeamModel, type TeamRole } from "./orchestrationTeamMock";
import {
  holdFavorites,
  pickRoleModel,
  toggleFavorite,
  useOrchestrationTeam,
} from "./orchestrationTeamState";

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

export const scrollRowIntoView = (node: Element | null | undefined) =>
  node?.closest("[data-team-role]")?.scrollIntoView({ block: "nearest" });

// Closes that leave the user at the role's row. Tabbing out or a shortcut moved focus elsewhere.
const STAY_REASONS: readonly MenuPrimitive.Root.ChangeEventReason[] = [
  "item-press",
  "escape-key",
  "trigger-press",
];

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
      acpRegistryAgentId={props.model.acpRegistryAgentId}
      acpRegistryIconUrl={props.model.acpRegistryIconUrl}
      className={size}
      iconClassName={size}
    />
  );
}

/**
 * Every model, favorites first and then by provider. The Orchestrator picks one as a radio that
 * closes the menu; other roles get checkboxes that stay open for picking several. Edit favorites
 * adds or drops models from the favorite squares everywhere, once the menu closes: groups and
 * squares read the favorites frozen at open, the submenu the live ones.
 */
export function OrchestrationTeamModelMenu(props: {
  role: TeamRole;
  trigger: ReactElement;
  triggerLabel: string;
  /** Lets a trigger outside this component open the same menu. */
  handle?: MenuPrimitive.Handle<unknown> | undefined;
  /** Positions the popup on this element instead of whichever trigger opened it. */
  anchor?: MenuPrimitive.Positioner.Props["anchor"] | undefined;
  /** Where focus returns when a pick unmounted the trigger that opened the menu. */
  fallbackFocus?: (() => HTMLElement | null | undefined) | undefined;
  children: ReactNode;
}) {
  const { models, favorites, frozenFavorites } = useOrchestrationTeam();
  const grouped = frozenFavorites ?? favorites;
  const [search, setSearch] = useState("");
  const focusOut = useCloseOnFocusOut();
  const opener = useRef<Element | undefined>(undefined);
  const isOpen = useRef(false);
  const scrollFrame = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops a pending close scroll at unmount
  useEffect(() => () => window.cancelAnimationFrame(scrollFrame.current), []);
  const popupRef = useRef<HTMLDivElement>(null);
  const subPopupRef = useRef<HTMLDivElement>(null);
  const releaseHold = useRef<(() => void) | undefined>(undefined);
  const thaw = () => {
    releaseHold.current?.();
    releaseHold.current = undefined;
  };
  // Stable, so a render never detaches it. StrictMode's simulated remount thaws, so a reattach
  // while open holds again; the cleanup thaws if the picker unmounts while open.
  const holdListRef = useStableCallback(() => {
    if (isOpen.current && !releaseHold.current) releaseHold.current = holdFavorites();
    return thaw;
  });
  const { fallbackFocus } = props;
  const needle = search.trim().toLowerCase();
  const matches = models.filter((model) =>
    `${model.name} ${model.shortName} ${model.providerName}`.toLowerCase().includes(needle),
  );
  // Favorites list in starring order, so a newly starred model lands last like its square.
  const favoriteMatches = grouped.flatMap((id) => matches.filter((model) => model.id === id));
  const groups = [
    { id: "favorites", label: COPY.favoritesGroup, models: favoriteMatches },
    ...[...new Set(models.map((model) => model.providerName))].map((provider) => ({
      id: `provider:${provider}`,
      label: provider,
      models: matches.filter(
        (model) => model.providerName === provider && !grouped.includes(model.id),
      ),
    })),
  ].filter((group) => group.models.length > 0);
  const single = props.role.kind === "orchestrator";
  const list = groups.map((group) => (
    <MenuGroup key={group.id}>
      <MenuGroupLabel>{group.label}</MenuGroupLabel>
      {group.models.map((model) => {
        const label = (
          <span className="flex min-w-0 items-center gap-2">
            <ModelIcon model={model} size="sm" />
            <span className="min-w-0 flex-1 truncate">{model.name}</span>
            {single ? (
              <span className="flex w-4 shrink-0 justify-center">
                <MenuRadioItemIndicator />
              </span>
            ) : null}
          </span>
        );
        return single ? (
          <MenuRadioItem key={model.id} value={model.id} closeOnClick>
            {label}
          </MenuRadioItem>
        ) : (
          <MenuCheckboxItem
            key={model.id}
            checked={props.role.modelIds.includes(model.id)}
            onCheckedChange={() => pickRoleModel(props.role.id, model.id)}
            closeOnClick={false}
            indicatorPlacement="end"
          >
            {label}
          </MenuCheckboxItem>
        );
      })}
    </MenuGroup>
  ));

  return (
    <MenuPrimitive.FilterProvider filter={null}>
      <Menu
        modal={false}
        handle={props.handle}
        actionsRef={focusOut.actionsRef}
        onOpenChange={(open, details) => {
          isOpen.current = open;
          window.cancelAnimationFrame(scrollFrame.current);
          if (open) {
            opener.current = details.trigger;
            if (!releaseHold.current) releaseHold.current = holdFavorites();
          } else {
            setSearch("");
            // Thaw in the closing commit, before the exit animation ends: a square starred into
            // the favorites must unmount before `finalFocus` checks whether the opener is still there.
            thaw();
            const target = details.event?.target;
            // A press on another role in the list must not move it between pointerdown and click.
            const pressedOutsideList =
              details.reason === "outside-press" &&
              !(target instanceof Element && target.closest("[data-model-picker-content]"));
            if (STAY_REASONS.includes(details.reason) || pressedOutsideList) {
              // Wait a frame so thaw() and radio picks commit before scrolling the row into view.
              scrollFrame.current = window.requestAnimationFrame(() =>
                scrollRowIntoView(opener.current?.isConnected ? opener.current : fallbackFocus?.()),
              );
            }
          }
        }}
      >
        <MenuTrigger render={props.trigger} aria-label={props.triggerLabel}>
          {props.children}
        </MenuTrigger>
        <MenuPopup
          ref={popupRef}
          anchor={props.anchor}
          align="start"
          className="w-64"
          data-model-picker-option-menu
          {...composerFloatingLayerProps}
          onBlur={focusOut.onBlur}
          finalFocus={
            fallbackFocus &&
            (() => {
              const active = document.activeElement;
              // Base UI always moves focus for a callback, so leave focus the user moved out.
              if (
                active !== document.body &&
                !popupRef.current?.contains(active) &&
                !subPopupRef.current?.contains(active)
              )
                return false;
              return opener.current?.isConnected ? true : (fallbackFocus() ?? true);
            })
          }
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
            {/* Starring moves nothing while open. */}
            <div ref={holdListRef}>
              {single ? (
                <MenuRadioGroup
                  aria-label={roleSquaresLabel(props.role)}
                  value={props.role.modelIds[0]}
                  onValueChange={(id: string) => pickRoleModel(props.role.id, id)}
                >
                  {list}
                </MenuRadioGroup>
              ) : (
                list
              )}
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
              <MenuSubPopup
                ref={subPopupRef}
                data-model-picker-option-menu
                {...composerFloatingLayerProps}
              >
                {models.map((model) => (
                  <MenuCheckboxItem
                    key={model.id}
                    checked={favorites.includes(model.id)}
                    closeOnClick={false}
                    indicatorPlacement="end"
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
