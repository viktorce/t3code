import { CheckIcon, UsersRoundIcon } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import { cn } from "~/lib/utils";

import { ComposerControl } from "../chat/ComposerControl";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  COPY,
  named,
  TEAM_ICONS,
  type TeamConfig,
  type TeamIconId,
  type TeamModel,
  teamIconLabel,
  teamIconOf,
  teamIconSource,
} from "./orchestrationTeamMock";
import { focusLeftPopup, ModelIcon } from "./OrchestrationTeamModelMenu";
import { setTeamIcon } from "./orchestrationTeamState";

const GRID_COLUMNS = 6;

function AutoIcon({ autoModel }: { autoModel: TeamModel | null }) {
  return autoModel ? (
    <ModelIcon model={autoModel} size="sm" />
  ) : (
    <UsersRoundIcon className="size-4 shrink-0" />
  );
}

/** The team's chosen glyph, or its Auto icon, in one fixed box so swapping never shifts text. */
export function TeamIcon(props: { icon: TeamIconId | null; autoModel: TeamModel | null }) {
  const Glyph = TEAM_ICONS.find((entry) => entry.id === props.icon)?.Glyph;
  return (
    <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
      {Glyph ? <Glyph className="size-4" /> : <AutoIcon autoModel={props.autoModel} />}
    </span>
  );
}

/** Option 0 is Auto; 1 to `last` fill the glyph grid row by row. Null for keys the grid ignores. */
function targetOption(key: string, index: number, last: number): number | null {
  const column = (index - 1) % GRID_COLUMNS;
  switch (key) {
    case "ArrowRight":
      return index > 0 && column < GRID_COLUMNS - 1 && index < last ? index + 1 : index;
    case "ArrowLeft":
      return index > 0 && column > 0 ? index - 1 : index;
    case "ArrowDown":
      if (index === 0) return 1;
      return index + GRID_COLUMNS <= last ? index + GRID_COLUMNS : index;
    case "ArrowUp":
      return index <= GRID_COLUMNS ? 0 : index - GRID_COLUMNS;
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

function moveOptionFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
  const index = options.findIndex((option) => option === document.activeElement);
  if (index < 0) return;
  // Left and Right swap in RTL.
  const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
  const key =
    rtl && event.key === "ArrowLeft"
      ? "ArrowRight"
      : rtl && event.key === "ArrowRight"
        ? "ArrowLeft"
        : event.key;
  const target = targetOption(key, index, options.length - 1);
  if (target === null) return;
  event.preventDefault();
  options[target]?.focus();
}

export function TeamIconMenu({ config }: { config: TeamConfig }) {
  const [open, setOpen] = useState(false);
  // Roving focus: the last focused option is the one Tab returns to.
  const [focused, setFocused] = useState<number | null>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const headerId = useId();
  const source = teamIconSource(config);
  const detail = source ? `${source.model.shortName} · ${named(source.role.name)}` : COPY.noModels;
  const activeLabel = TEAM_ICONS.find((entry) => entry.id === config.icon)?.label ?? COPY.autoIcon;
  const selectedIndex =
    config.icon === null ? 0 : TEAM_ICONS.findIndex((entry) => entry.id === config.icon) + 1;
  const optionProps = (icon: TeamIconId | null, index: number, className: string) => {
    const selected = config.icon === icon;
    return {
      ref: selected ? selectedRef : undefined,
      role: "option",
      "aria-selected": selected,
      tabIndex: index === (focused ?? selectedIndex) ? 0 : -1,
      onFocus: () => setFocused(index),
      // The selected option keeps its tint on hover, like a selected favorite square.
      className: cn(
        "flex cursor-pointer items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected ? "bg-primary/12 ring-1 ring-inset ring-primary/70" : "hover:bg-accent",
        className,
      ),
      onClick: () => {
        setTeamIcon(icon);
        setOpen(false);
      },
    };
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setFocused(null);
        setOpen(next);
      }}
    >
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <ComposerControl
                size="xs"
                className="w-7 border-border px-0 sm:w-6"
                aria-label={teamIconLabel(activeLabel)}
              />
            }
          />
        }
        label={COPY.teamIcon}
      >
        <TeamIcon {...teamIconOf(config)} />
      </SharedTooltipTrigger>
      <PopoverPopup
        align="start"
        padding="none"
        width="sm"
        aria-label={COPY.teamIcon}
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          if (focusLeftPopup(event)) setOpen(false);
        }}
        initialFocus={selectedRef}
      >
        <div className="p-1">
          <div id={headerId} className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
            {COPY.teamIcon}
          </div>
          <div role="listbox" aria-labelledby={headerId} onKeyDown={moveOptionFocus}>
            <button
              type="button"
              {...optionProps(null, 0, "min-h-8 w-full gap-2 px-2 text-base sm:min-h-7 sm:text-sm")}
            >
              <AutoIcon autoModel={source?.model ?? null} />
              <span className="shrink-0">{COPY.autoIcon}</span>
              <span className="ms-auto min-w-0 truncate ps-2 text-secondary-label">{detail}</span>
              <span className="flex w-4 shrink-0 justify-center">
                {config.icon === null ? <CheckIcon className="size-3.5" /> : null}
              </span>
            </button>
            <div role="none" className="mx-2 my-1 h-px bg-border" />
            <div role="none" className="grid grid-cols-6 gap-0.5">
              {TEAM_ICONS.map(({ id, label, Glyph }, index) => (
                <button
                  key={id}
                  type="button"
                  aria-label={label}
                  {...optionProps(id, index + 1, "h-8 justify-center sm:h-7")}
                >
                  <Glyph className="size-4" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
