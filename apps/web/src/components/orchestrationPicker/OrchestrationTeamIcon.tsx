import { UsersRoundIcon } from "lucide-react";

import { ComposerControl } from "../chat/ComposerControl";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import {
  COPY,
  named,
  TEAM_ICONS,
  type TeamConfig,
  teamIconLabel,
  teamIconSource,
} from "./orchestrationTeamMock";
import { ModelIcon } from "./OrchestrationTeamModelMenu";
import { setTeamIcon } from "./orchestrationTeamState";

function AutoIcon({ config }: { config: TeamConfig }) {
  const source = teamIconSource(config);
  return source ? (
    <ModelIcon model={source.model} size="sm" />
  ) : (
    <UsersRoundIcon className="size-4" />
  );
}

/** The team's chosen glyph, or its Auto icon, in one fixed box so swapping never shifts text. */
export function TeamIcon({ config }: { config: TeamConfig }) {
  const Glyph = TEAM_ICONS.find((icon) => icon.id === config.icon)?.Glyph;
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {Glyph ? <Glyph className="size-4" /> : <AutoIcon config={config} />}
    </span>
  );
}

export function TeamIconMenu({ config }: { config: TeamConfig }) {
  const source = teamIconSource(config);
  return (
    <Menu modal={false}>
      <MenuTrigger
        render={<ComposerControl size="xs" className="w-7 border-border px-0 sm:w-6" />}
        aria-label={teamIconLabel(config.name)}
      >
        <TeamIcon config={config} />
      </MenuTrigger>
      <MenuPopup
        align="start"
        className="w-56"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
      >
        <MenuGroup>
          <MenuGroupLabel>{COPY.teamIcon}</MenuGroupLabel>
          <MenuRadioGroup
            className="grid grid-cols-6"
            value={config.icon ?? "auto"}
            onValueChange={(value: string) =>
              setTeamIcon(TEAM_ICONS.find((icon) => icon.id === value)?.id ?? null)
            }
          >
            <MenuRadioItem value="auto" className="col-span-full" closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                <AutoIcon config={config} />
                {COPY.autoIcon}
                <MenuItemDetail>
                  {source
                    ? `${source.model.shortName} · ${named(source.role.name)}`
                    : COPY.noModels}
                </MenuItemDetail>
              </span>
            </MenuRadioItem>
            {TEAM_ICONS.map(({ id, label, Glyph }) => (
              <MenuRadioItem
                key={id}
                value={id}
                className="justify-center"
                aria-label={label}
                closeOnClick
              >
                <span className="flex justify-center">
                  <Glyph className="size-4" />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
