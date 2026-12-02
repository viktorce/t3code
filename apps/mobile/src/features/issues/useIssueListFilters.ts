import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_ISSUE_LIST_FILTERS,
  IssueListFilters,
  type IssueSavedView,
} from "@t3tools/client-runtime/issue-list";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import { AsyncResult, type Atom } from "effect/reactivity";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

const isIssueListFilters = Schema.is(IssueListFilters);

const selectIssueListFilters = (preferences: Atom.Type<typeof mobilePreferencesAtom>) =>
  (AsyncResult.isSuccess(preferences) ? preferences.value.issueListFilters : undefined) ??
  DEFAULT_ISSUE_LIST_FILTERS;

/** The issue list's filters, saved across restarts. */
export function useIssueListFilters() {
  const filters = useAtomValue(mobilePreferencesAtom, selectIssueListFilters);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });

  const updateFilters = (
    patch: Partial<IssueListFilters> | ((current: IssueListFilters) => Partial<IssueListFilters>),
  ) => {
    void savePreferences({
      transform: (current) => {
        const base = current.issueListFilters ?? DEFAULT_ISSUE_LIST_FILTERS;
        const next = { ...base, ...(typeof patch === "function" ? patch(base) : patch) };
        // An out-of-bounds pick would fail to load next launch and reset every filter.
        return isIssueListFilters(next) ? { issueListFilters: next } : {};
      },
    });
  };

  const applyView = async ({ state, involvement, sort, labels, assignee }: IssueSavedView) => {
    const result = await savePreferences({
      issueListFilters: { state, involvement, sort, labels, assignee },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  };

  return { filters, updateFilters, applyView } as const;
}
