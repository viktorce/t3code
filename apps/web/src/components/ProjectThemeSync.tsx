import { useAtomValue } from "@effect/atom-react";
import {
  resolveProjectDisplayTitle,
  resolveProjectThemeKeysForProject,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useLayoutEffect } from "react";

import {
  markActiveProjectThemeContextProvisional,
  setActiveProjectThemeContext,
} from "../hooks/projectThemeStore";
import { formatProjectThemeDisplayName } from "../hooks/useProjectThemeState";
import { useClientSettings } from "../hooks/useSettings";
import { useShownThreadProjectRef } from "../hooks/useShownThreadProjectRef";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useProject, useProjects } from "../state/entities";
import { environmentUnreachableAtom } from "../state/presentation";
import { useEnvironmentShellStatus } from "../state/shell";
import { isThreadRouteSnapshotAuthoritative, type ThreadRouteTarget } from "../threadRoutes";

/** Clears any active or provisional project theme override on non-thread or recovery screens without overwriting thread boot hints. */
export function ClearProjectTheme() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Resets the active project theme override to global before paint on non-thread and recovery screens.
  useLayoutEffect(() => {
    setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
  }, []);
  return null;
}

function ThreadProjectThemeSync({
  pathname,
  target,
}: {
  readonly pathname: string;
  readonly target: ThreadRouteTarget;
}) {
  const gt = useGT();
  const { projectRef, isLoading, isUnreachable } = useShownThreadProjectRef(target);
  const project = useProject(projectRef);
  const projects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const projectShellStatus = useEnvironmentShellStatus(projectRef?.environmentId ?? null);
  const projectEnvironmentUnreachable = useAtomValue(
    environmentUnreachableAtom(projectRef?.environmentId ?? null),
  );

  const themeKeys = project
    ? resolveProjectThemeKeysForProject(project, projects, groupingSettings)
    : null;
  const themeKeysKey = themeKeys ? themeKeys.join("\0") : "";
  const projectName = project
    ? formatProjectThemeDisplayName(
        {
          ...(project.isScratch ? { isScratch: true } : {}),
          displayName: resolveProjectDisplayTitle(project, projects, groupingSettings),
        },
        gt`No project`,
      )
    : null;
  const waitingForProjectRecord =
    projectRef !== null &&
    project === null &&
    !projectEnvironmentUnreachable &&
    !isThreadRouteSnapshotAuthoritative(projectShellStatus);
  const preserveBootHintOnClear = isUnreachable || projectEnvironmentUnreachable;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Syncs the active thread's project theme override and route-scoped boot hint onto :root before paint.
  useLayoutEffect(() => {
    if (themeKeysKey.length > 0) {
      setActiveProjectThemeContext(
        {
          keys: themeKeysKey.split("\0"),
          name: projectName,
          provisional: false,
        },
        pathname,
      );
      return;
    }
    if (waitingForProjectRecord || isLoading) {
      // Keep the painted theme steady while the next thread loads, but mark it provisional so
      // toasts do not target the previous project during navigation.
      markActiveProjectThemeContextProvisional();
      return;
    }
    setActiveProjectThemeContext(
      null,
      pathname,
      preserveBootHintOnClear ? { preserveBootHint: true } : undefined,
    );
  }, [
    isLoading,
    pathname,
    preserveBootHintOnClear,
    projectName,
    themeKeysKey,
    waitingForProjectRecord,
  ]);

  return null;
}

/**
 * Syncs the active project's theme override from the shown thread route.
 * Stays provisional on `/` while IndexDraftLanding opens the initial draft,
 * paints `/settings/appearance` in the global theme so global theme cards preview live,
 * and clears on non-thread routes or when the authenticated app shell unmounts.
 */
export function ProjectThemeSync() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { shownTarget } = useShownThreadRouteTarget();
  const effectiveTarget = pathname === "/settings/appearance" ? null : shownTarget;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears any project theme override on non-thread routes and Appearance settings before paint while keeping `/` provisional.
  useLayoutEffect(() => {
    if (effectiveTarget !== null) return;
    if (pathname === "/") {
      markActiveProjectThemeContextProvisional();
      return;
    }
    setActiveProjectThemeContext(null, pathname, { preserveBootHint: true });
  }, [effectiveTarget, pathname]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clears any active override if the authenticated app shell unmounts (for example, navigating to Welcome, Pair, or signing out).
  useLayoutEffect(() => {
    return () => {
      setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
    };
  }, []);

  return effectiveTarget !== null ? (
    <ThreadProjectThemeSync pathname={pathname} target={effectiveTarget} />
  ) : null;
}
