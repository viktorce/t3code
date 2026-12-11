import type {
  ModelSelection,
  OrchestrationV2Team,
  OrchestrationV2TeamRef,
} from "@t3tools/contracts";
import { type ReactNode, useSyncExternalStore } from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import type { ProviderInstanceEntry } from "../../providerInstances";
import type { ModelEsque } from "./providerIconUtils";

type Study = typeof import("../orchestrationPicker/OrchestrationTeamPicker");
type OrchestrationTeamSlug = "on" | "dropdown";

const QUERY_PARAM = "orchestrationTeam";
const STORAGE_KEY = "t3code:dev:orchestration-team";

const isSlug = (value: string | null): value is OrchestrationTeamSlug =>
  value === "on" || value === "dropdown";

// Session storage keeps the flag on routes that drop unknown search params.
function readActiveSlug(): OrchestrationTeamSlug | null {
  if (typeof window === "undefined") return null;
  const requested = new URLSearchParams(window.location.search).get(QUERY_PARAM);
  try {
    if (requested === "off") sessionStorage.removeItem(STORAGE_KEY);
    else if (isSlug(requested)) sessionStorage.setItem(STORAGE_KEY, requested);
    else {
      const stored = sessionStorage.getItem(STORAGE_KEY);
      return isSlug(stored) ? stored : null;
    }
  } catch {}
  return isSlug(requested) ? requested : null;
}

export const activeOrchestrationTeamSlug = import.meta.env.DEV ? readActiveSlug() : null;

let study: Study | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

// The DEV guard folds this import, and every orchestrationPicker module with it, out of
// production builds. Without the flag nothing loads in dev or in tests either.
if (import.meta.env.DEV && activeOrchestrationTeamSlug !== null) {
  void import("../orchestrationPicker/OrchestrationTeamPicker")
    .then((loaded) => {
      study = loaded;
      loaded.subscribeTeam(notify);
      notify();
    })
    .catch((error: unknown) => console.error("[orchestration-team-study] Failed to load", error));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getStudy = () => study;
const getTrigger = () => study?.getTeamTrigger() ?? null;
const getPreview = () => study?.getTeamPreview() ?? null;

/**
 * The loaded study wherever `ComposerHandleContext` is set. `CommandPalette.tsx` provides it
 * app-wide and only `SideThreadPane` and `WorkflowThreadPane` null it, so Settings pickers stay
 * stock only because they are not docked. `null` before the study loads.
 */
function useStudy() {
  const inComposer = useComposerHandleContext() !== null;
  const loaded = useSyncExternalStore(subscribe, getStudy, getStudy);
  return inComposer ? loaded : null;
}

/** The active team for the composer trigger while Team mode is on; `null` keeps the stock trigger. */
function useDevTeamTrigger(docked: boolean) {
  const loaded = useStudy();
  const trigger = useSyncExternalStore(subscribe, getTrigger, getTrigger);
  if (!docked || !loaded || !trigger) return null;
  return {
    name: trigger.name,
    label: trigger.label,
    icon: <loaded.TeamIcon icon={trigger.icon} autoModel={trigger.autoModel} />,
  };
}

/**
 * Dev-only `?orchestrationTeam=` exploration: a Model and Team switch at the top of the docked
 * model picker. Without the flag, or in a side or workflow thread, it renders the picker unchanged.
 */
function DevTeamFrame(props: {
  /** The Model tab's pick, which becomes the Orchestrator on a switch to Team. */
  entry: ProviderInstanceEntry | null;
  model: ModelEsque | undefined;
  children: ReactNode;
}) {
  const loaded = useStudy();
  if (!loaded) return props.children;
  return <loaded.OrchestrationTeamPicker {...props} />;
}

/** Team mode's footer controls, in place of the model's speed and Ultracode controls. */
function useDevTeamFooterLead() {
  const loaded = useStudy();
  const trigger = useSyncExternalStore(subscribe, getTrigger, getTrigger);
  return loaded && trigger ? <loaded.TeamFooterLead /> : null;
}

/**
 * Prompt-free team preview while the dev Team UI is loaded (`team: null` in Model mode);
 * `undefined` when inactive so stock clients never claim a Team -> Model switch.
 */
function useDevTeamDispatch(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  fallback: ModelSelection | null,
):
  | {
      readonly team: OrchestrationV2TeamRef | null;
      readonly modelSelection: ModelSelection | null;
    }
  | undefined {
  const loaded = useStudy();
  const preview = useSyncExternalStore(subscribe, getPreview, getPreview);
  if (!loaded) return undefined;
  if (!preview) return { team: null, modelSelection: null };
  return {
    team: preview.team,
    modelSelection: loaded.resolveOrchestratorModelSelection(
      preview.orchestratorModel,
      entries,
      fallback,
    ),
  };
}

/**
 * Reads the latest team and Orchestrator selection at send time (`team: null` in Model mode);
 * `undefined` when the dev Team UI is inactive so sends omit `team` and keep the server's team.
 */
function readDevTeamDispatch(
  inComposer: boolean,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  fallback: ModelSelection,
):
  | { readonly team: OrchestrationV2Team | null; readonly modelSelection: ModelSelection }
  | undefined {
  if (!inComposer || !study) return undefined;
  const dispatch = study.getTeamDispatch();
  if (!dispatch) return { team: null, modelSelection: fallback };
  return {
    team: dispatch.team,
    modelSelection:
      study.resolveOrchestratorModelSelection(dispatch.orchestratorModel, entries, fallback) ??
      fallback,
  };
}

// Production builds take the no-ops, so the composer runs none of the study's hooks there.
const none = () => null;
const absent = () => undefined;
const never = () => false;
const passthrough = ({ children }: { children: ReactNode }) => children;

export const useTeamTrigger: typeof useDevTeamTrigger = import.meta.env.DEV
  ? useDevTeamTrigger
  : none;
export const useTeamFooterLead: typeof useDevTeamFooterLead = import.meta.env.DEV
  ? useDevTeamFooterLead
  : none;
export const useTeamDispatch: typeof useDevTeamDispatch = import.meta.env.DEV
  ? useDevTeamDispatch
  : absent;
export const readTeamDispatch: typeof readDevTeamDispatch = import.meta.env.DEV
  ? readDevTeamDispatch
  : absent;
export const OrchestrationTeamFrame: typeof DevTeamFrame = import.meta.env.DEV
  ? DevTeamFrame
  : passthrough;

const devTeamInitialFocus = (popup: HTMLElement | null) => study?.teamInitialFocus(popup) ?? null;
const devShowTeamRoles = () => study?.showTeamRoles() ?? false;

/** Where focus starts when the picker opens in Team mode; `null` falls back to the model search. */
export const teamInitialFocus: typeof devTeamInitialFocus = import.meta.env.DEV
  ? devTeamInitialFocus
  : none;
/** Leaves the team's Prompt view so the effort shortcut has a role to land on. */
export const showTeamRoles: typeof devShowTeamRoles = import.meta.env.DEV
  ? devShowTeamRoles
  : never;
