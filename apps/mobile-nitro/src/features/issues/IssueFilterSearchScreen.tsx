import { useAtomValue } from "@effect/atom-react";
import { unofferedIssueFilters } from "@t3tools/client-runtime/issue-list";
import { msg } from "gt-i18n";
import { useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { mergedIssueCandidates } from "../../state/forge.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { Icon } from "../../ui/Icon.tsx";
import { RemoteImage } from "../../ui/RemoteImage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { labelColor } from "../forge/ForgeUI.tsx";
import { IssueCandidatesScreen } from "./IssueCandidatesScreen.tsx";
import { LabelDot } from "./IssuePickerScreens.tsx";
import { useIssueListFilters } from "./useIssueListFilters.ts";

const matches = (needle: string, ...fields: ReadonlyArray<string | null | undefined>) =>
  needle.length === 0 || fields.some((field) => field?.toLowerCase().includes(needle));

/** apps/mobile's IssueFilterSearchScreen: every listed scope's labels or people, for the list filter. */
export function IssueFilterSearchScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { kind, scopes } = useRoute().params as DetailRoutes["IssueFilterSearch"];
  const known = useAtomValue(mergedIssueCandidates.atom(scopes));
  const { filters, updateFilters } = useIssueListFilters();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const labels = kind === "labels";
  const unoffered = unofferedIssueFilters(filters, known);
  const candidates = labels
    ? [
        ...unoffered.labels.map((name) => ({ name, description: null, color: null })),
        ...known.labels,
      ]
        .filter((label) => matches(needle, label.name, label.description))
        .map((label) => ({
          key: label.name,
          title: label.name,
          ...(label.description ? { subtitle: label.description } : {}),
          leading: <LabelDot color={labelColor(label.color)} />,
          selected: filters.labels.includes(label.name),
        }))
    : [
        ...(unoffered.assignee ? [{ ...unoffered.assignee, avatarUrl: null }] : []),
        ...known.assignees,
      ]
        .filter((actor) => matches(needle, actor.login, actor.name))
        .map((actor) => ({
          key: actor.login,
          title: actor.login,
          ...(actor.name ? { subtitle: actor.name } : {}),
          leading: actor.avatarUrl ? (
            <RemoteImage url={actor.avatarUrl} size={24} />
          ) : (
            <Icon name="person.crop.circle" size={24} color={theme.iconMuted} />
          ),
          selected: filters.assignee?.login === actor.login,
        }));
  const loaded = labels ? known.labels.length > 0 : known.assignees.length > 0;
  return (
    <IssueCandidatesScreen
      title={labels ? m(msg("Filter by label")) : m(msg("Filter by assignee"))}
      noun={labels ? "labels" : "people"}
      query={query}
      onQueryChange={setQuery}
      candidates={candidates}
      allowed
      notice={candidates.length > 0 ? known.error : null}
      pending={known.isPending && !loaded}
      loadError={known.error}
      onRetry={() => mergedIssueCandidates.retry(appAtomRegistry, scopes)}
      truncated={known.truncated}
      onToggle={(key) => {
        if (labels) {
          updateFilters((current) => ({
            labels: current.labels.includes(key)
              ? current.labels.filter((name) => name !== key)
              : [...current.labels, key],
          }));
          return;
        }
        const actor = known.assignees.find((candidate) => candidate.login === key);
        updateFilters((current) => ({
          assignee:
            current.assignee?.login === key || !actor
              ? null
              : { login: actor.login, name: actor.name },
        }));
        navigation.goBack();
      }}
    />
  );
}
