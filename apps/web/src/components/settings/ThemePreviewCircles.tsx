import { useGT } from "gt-react";
import { MoonIcon, SunIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { THEME_PREVIEW_RENDER_SPECS } from "@t3tools/shared/themePreview";
import {
  type GlobalThemeOwnerPreview,
  type ThemeCardDefinition,
  type ThemeCardPreviewColors,
  type ThemeMode,
} from "../../themeCards";
import { cn } from "../../lib/utils";
import type { ThemeAppearance } from "../../themePalette";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function getThemePreviewStyle(
  colors: ThemeCardPreviewColors,
  mode: ThemeAppearance,
): CSSProperties {
  const spec = THEME_PREVIEW_RENDER_SPECS[mode];
  const modeBase = `color-mix(in oklab, ${colors.canvas} ${spec.baseWeight * 100}%, ${spec.baseTarget})`;
  const accentPosition = `${spec.accent.center[0] * 100}% ${spec.accent.center[1] * 100}%`;
  const actionPosition = `${spec.action.center[0] * 100}% ${spec.action.center[1] * 100}%`;
  return {
    backgroundColor: modeBase,
    backgroundImage: [
      `radial-gradient(circle at ${accentPosition} in oklab, ${colors.accent} 0%, color-mix(in oklab, ${colors.accent} ${spec.accent.middleOpacity * 100}%, transparent) ${spec.accent.middleOffset * 100}%, transparent ${spec.accent.endOffset * 100}%)`,
      `radial-gradient(circle at ${actionPosition} in oklab, color-mix(in oklab, ${colors.messageAction} ${spec.action.startOpacity * 100}%, transparent) 0%, transparent ${spec.action.endOffset * 100}%)`,
    ].join(", "),
  };
}

function themePreviewEdgeShadow(mode: ThemeAppearance): string {
  return mode === "dark"
    ? "inset 0 0 0 1px rgb(255 255 255 / 0.14), 0 1px 2px rgb(0 0 0 / 0.18)"
    : "inset 0 0 0 1px rgb(0 0 0 / 0.10), 0 1px 2px rgb(0 0 0 / 0.08)";
}

export function ThemePreviewCircle({
  colors,
  mode,
  className,
}: {
  colors: ThemeCardPreviewColors;
  mode: ThemeAppearance;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative block size-14 shrink-0 overflow-hidden rounded-full border-2 border-background",
        className,
      )}
      style={{ boxShadow: themePreviewEdgeShadow(mode) }}
    >
      <span
        className="absolute inset-0 rounded-full"
        style={{
          ...getThemePreviewStyle(colors, mode),
          filter: `blur(${THEME_PREVIEW_RENDER_SPECS[mode].blurAt56Px}px)`,
          transform: `scale(${THEME_PREVIEW_RENDER_SPECS[mode].scale})`,
        }}
      />
    </span>
  );
}

export function ThemePreviewSwatchPair({
  previews,
  alignSlots = true,
}: {
  readonly previews: ReadonlyArray<GlobalThemeOwnerPreview>;
  readonly alignSlots?: boolean;
}) {
  const light = previews.find((preview) => preview.mode === "light") ?? null;
  const dark = previews.find((preview) => preview.mode === "dark") ?? null;
  return (
    <span className="flex shrink-0 items-center gap-1" aria-hidden>
      {light ? (
        <ThemePreviewCircle colors={light.colors} mode="light" className="size-3 border-0" />
      ) : alignSlots ? (
        <span className="size-3" />
      ) : null}
      {dark ? (
        <ThemePreviewCircle colors={dark.colors} mode="dark" className="size-3 border-0" />
      ) : alignSlots ? (
        <span className="size-3" />
      ) : null}
    </span>
  );
}

export function ThemePreviewCircles({
  label,
  activeModes,
  onSelectMode,
  previews,
}: {
  label: string;
  activeModes: ReadonlyArray<ThemeMode>;
  onSelectMode: (mode: ThemeMode) => void;
  previews: ThemeCardDefinition["previews"];
}) {
  const gt = useGT();
  return (
    <div className="flex min-h-16 items-center justify-center gap-2.5 px-3 pt-3">
      {previews.map((preview) => {
        const mode = preview.mode;
        const isPicked = activeModes.includes(mode);
        return (
          <SharedTooltipTrigger
            key={mode}
            render={
              <button
                aria-label={
                  mode === "light"
                    ? gt`Use ${{ label }} light mode`
                    : gt`Use ${{ label }} dark mode`
                }
                aria-pressed={isPicked}
                className={cn(
                  "relative flex size-[68px] shrink-0 transform-gpu cursor-pointer items-center justify-center rounded-full p-1.5 outline-none transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-5 focus-visible:outline-foreground/60",
                  isPicked && "hover:scale-100",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectMode(mode);
                }}
                type="button"
              >
                <ThemePreviewCircle colors={preview.colors} mode={mode} />
                {isPicked ? (
                  <>
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-0 rounded-full"
                      style={{ boxShadow: "inset 0 0 0 2px var(--ring)" }}
                    />
                    <span
                      aria-hidden
                      className="pointer-events-none absolute bottom-0.5 right-0.5 flex size-5 items-center justify-center rounded-full border border-border/70 bg-background text-foreground shadow-sm"
                    >
                      {mode === "light" ? (
                        <SunIcon className="size-3" />
                      ) : (
                        <MoonIcon className="size-3" />
                      )}
                    </span>
                  </>
                ) : null}
              </button>
            }
            label={mode === "light" ? gt`Use for light mode only` : gt`Use for dark mode only`}
          />
        );
      })}
    </div>
  );
}
