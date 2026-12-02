import { useAtomValue } from "@effect/atom-react";
import { IssueListFilters, type IssueSavedView } from "@t3tools/client-runtime/issue-list";
import * as Schema from "effect/Schema";
import type { Atom } from "effect/reactivity";

import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";

const isIssueListFilters = Schema.is(IssueListFilters);

const selectIssueListFilters = (preferences: Atom.Type<typeof preferencesAtom>) =>
  preferences.issueListFilters;

/** apps/mobile's useIssueListFilters: the issue list's filters, saved across restarts. */
export function useIssueListFilters() {
  const filters = useAtomValue(preferencesAtom, selectIssueListFilters);
  const updateFilters = (
    patch: Partial<IssueListFilters> | ((current: IssueListFilters) => Partial<IssueListFilters>),
  ) => {
    const current = readPreferences().issueListFilters;
    const next = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
    // Saving encodes every preference, so one out-of-bounds label would fail all later saves.
    if (isIssueListFilters(next)) void savePreferences({ issueListFilters: next });
  };
  const applyView = ({ state, involvement, sort, labels, assignee }: IssueSavedView) =>
    savePreferences({ issueListFilters: { state, involvement, sort, labels, assignee } });
  return { filters, updateFilters, applyView } as const;
}
