import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { useComposerDraftStore } from "../composerDraftStore";
import { useQuietThreadShell } from "../state/entities";
import { environmentUnreachableAtom } from "../state/presentation";
import { useEnvironmentShellStatus } from "../state/shell";
import { useEnvironmentThread } from "../state/threads";
import {
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
  type ThreadRouteTarget,
} from "../threadRoutes";

export interface ShownThreadProjectResolution {
  readonly projectRef: ScopedProjectRef | null;
  readonly isLoading: boolean;
  readonly isUnreachable: boolean;
}

/** Resolves the project ref for a server or draft thread route target, including promoted drafts and unlisted settled threads. */
export function useShownThreadProjectRef(
  target: ThreadRouteTarget | null,
): ShownThreadProjectResolution {
  const draftId = target?.kind === "draft" ? target.draftId : null;
  const draftSession = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const draftRedirect = useComposerDraftStore((store) =>
    draftId === null ? null : store.getPromotedDraftRedirect(draftId),
  );
  const draftRedirectShell = useQuietThreadShell(draftRedirect ?? null);

  const serverThreadRef = target?.kind === "server" ? target.threadRef : null;
  const serverThreadShell = useQuietThreadShell(serverThreadRef);
  const draftThread = useComposerDraftStore((store) =>
    serverThreadRef ? store.getDraftThreadByRef(serverThreadRef) : null,
  );
  const unlistedThreadRef =
    serverThreadRef !== null && serverThreadShell === null && draftThread === null
      ? serverThreadRef
      : draftRedirect !== null && draftRedirectShell === null
        ? draftRedirect
        : null;
  const unlistedThreadDetail = useEnvironmentThread(
    unlistedThreadRef?.environmentId ?? null,
    unlistedThreadRef?.threadId ?? null,
  );
  const activeEnvironmentId =
    serverThreadRef?.environmentId ??
    (draftRedirect !== null && draftRedirectShell === null ? draftRedirect.environmentId : null);
  const shellStatus = useEnvironmentShellStatus(activeEnvironmentId);
  const environmentUnreachable = useAtomValue(environmentUnreachableAtom(activeEnvironmentId));

  if (target === null) {
    return { projectRef: null, isLoading: false, isUnreachable: false };
  }

  if (target.kind === "draft") {
    if (draftSession) {
      return {
        projectRef: scopeProjectRef(draftSession.environmentId, draftSession.projectId),
        isLoading: false,
        isUnreachable: false,
      };
    }
    if (draftRedirect) {
      if (draftRedirectShell && draftRedirectShell.deletedAt == null) {
        return {
          projectRef: scopeProjectRef(draftRedirect.environmentId, draftRedirectShell.projectId),
          isLoading: false,
          isUnreachable: false,
        };
      }
      const promotedThread = Option.getOrNull(
        Option.map(unlistedThreadDetail.data, (payload) => payload.thread),
      );
      if (
        promotedThread &&
        promotedThread.deletedAt === null &&
        promotedThread.archivedAt === null
      ) {
        return {
          projectRef: scopeProjectRef(draftRedirect.environmentId, promotedThread.projectId),
          isLoading: false,
          isUnreachable: false,
        };
      }
      const renderState = resolveThreadRouteRenderState({
        bootstrapComplete: isThreadRouteSnapshotAuthoritative(shellStatus),
        serverThreadExists: draftRedirectShell !== null,
        serverThreadDeleted: draftRedirectShell?.deletedAt != null,
        unlistedThreadDetail,
        draftThreadExists: false,
        environmentUnreachable,
      });
      return {
        projectRef: null,
        isLoading: renderState === "loading",
        isUnreachable: renderState === "unreachable",
      };
    }
    return { projectRef: null, isLoading: false, isUnreachable: false };
  }

  if (serverThreadShell && serverThreadShell.deletedAt == null) {
    return {
      projectRef: scopeProjectRef(target.threadRef.environmentId, serverThreadShell.projectId),
      isLoading: false,
      isUnreachable: false,
    };
  }
  if (draftThread) {
    return {
      projectRef: scopeProjectRef(draftThread.environmentId, draftThread.projectId),
      isLoading: false,
      isUnreachable: false,
    };
  }
  const unlistedThread = Option.getOrNull(
    Option.map(unlistedThreadDetail.data, (payload) => payload.thread),
  );
  if (unlistedThread && unlistedThread.deletedAt === null && unlistedThread.archivedAt === null) {
    return {
      projectRef: scopeProjectRef(target.threadRef.environmentId, unlistedThread.projectId),
      isLoading: false,
      isUnreachable: false,
    };
  }

  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete: isThreadRouteSnapshotAuthoritative(shellStatus),
    serverThreadExists: serverThreadShell !== null,
    serverThreadDeleted: serverThreadShell?.deletedAt != null,
    unlistedThreadDetail,
    draftThreadExists: false,
    environmentUnreachable,
  });
  return {
    projectRef: null,
    isLoading: renderState === "loading",
    isUnreachable: renderState === "unreachable",
  };
}
