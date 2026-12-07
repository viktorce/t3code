import { useSyncExternalStore } from "react";

const ORCHESTRATION_PICKER_VARIANTS = [
  "01-composer-footer-chip",
  "02-model-picker-team-mode",
  "03-composer-context-strip",
  "04-composer-top-bar",
  "05-chat-header-chip",
  "06-thread-details-section",
  "07-draft-hero-panel",
  "08-settings-threads-section",
  "09-sidebar-footer-popover",
  "10-command-palette-submenu",
] as const;

export type OrchestrationPickerVariant = (typeof ORCHESTRATION_PICKER_VARIANTS)[number];

const QUERY_PARAM = "orchestrationPicker";
const STORAGE_KEY = "t3code:dev:orchestration-picker";

function isVariant(value: string | null): value is OrchestrationPickerVariant {
  return ORCHESTRATION_PICKER_VARIANTS.some((variant) => variant === value);
}

// Session storage keeps the variant on routes that drop unknown search params, such as Settings.
function readActiveVariant(): OrchestrationPickerVariant | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const requested = new URLSearchParams(window.location.search).get(QUERY_PARAM);
  try {
    if (requested === "off") sessionStorage.removeItem(STORAGE_KEY);
    else if (isVariant(requested)) sessionStorage.setItem(STORAGE_KEY, requested);
    else {
      const stored = sessionStorage.getItem(STORAGE_KEY);
      return isVariant(stored) ? stored : null;
    }
  } catch {}
  return isVariant(requested) ? requested : null;
}

export const activeOrchestrationPickerVariant = readActiveVariant();

let open = true;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getOpen = () => open;

export function setOrchestrationPickerOpen(next: boolean) {
  open = next;
  for (const listener of listeners) listener();
}

/** The shared open state when `variant` is the active one, otherwise null. */
export function useOrchestrationPickerVariant(
  variant: OrchestrationPickerVariant,
): { open: boolean } | null {
  const isOpen = useSyncExternalStore(subscribe, getOpen, getOpen);
  return activeOrchestrationPickerVariant === variant ? { open: isOpen } : null;
}
