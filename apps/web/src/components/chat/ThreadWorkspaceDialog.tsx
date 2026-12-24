import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useMessages, T, useGT } from "gt-react";
import { FolderXIcon } from "lucide-react";
import { useState } from "react";

import { projectEnvironment } from "../../state/projects";
import {
  closeThreadWorkspaceDialog,
  openThreadWorkspaceDialog,
  threadWorkspaceDialogAtom,
  type ThreadWorkspaceDialogRequest,
} from "../../state/threadWorkspace";
import { useAtomCommand } from "../../state/use-atom-command";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";

export function MissingWorkspaceWarning({
  thread,
  path,
  changeProject,
  canMove,
  canLeaveProject,
  checking,
  onCheck,
}: {
  readonly thread: ScopedThreadRef;
  readonly path: string;
  readonly changeProject: boolean;
  readonly canMove: boolean;
  readonly canLeaveProject: boolean;
  readonly checking: boolean;
  readonly onCheck: () => void;
}) {
  const gt = useGT();
  return (
    <div className="chat-content-lane py-3">
      <Alert variant="warning" size="compact" controlAlignment="first-line">
        <FolderXIcon />
        <AlertTitle>
          <T>Workspace folder missing</T>
        </AlertTitle>
        <AlertDescription>
          <code className="break-all">{path}</code>
          <div className="flex flex-wrap gap-1.5">
            {canMove ? (
              <>
                <Button
                  size="xs"
                  onClick={() =>
                    openThreadWorkspaceDialog(
                      thread,
                      changeProject ? "project-directory" : "directory",
                    )
                  }
                >
                  {changeProject ? <T>Change project folder</T> : <T>Choose folder</T>}
                </Button>
                {canLeaveProject ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => openThreadWorkspaceDialog(thread, "scratch")}
                  >
                    <T>Continue without project</T>
                  </Button>
                ) : null}
              </>
            ) : null}
            <Button size="xs" variant="ghost" disabled={checking} onClick={onCheck}>
              {checking ? gt`Checking…` : gt`Check again`}
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}

export function ThreadWorkspaceDialogHost() {
  const request = useAtomValue(threadWorkspaceDialogAtom);
  return request === null ? null : (
    // The key is on the window wrapper: a request that replaces another opens in its own window.
    <DialogWindow key={request.id} onWindowClosed={() => closeThreadWorkspaceDialog(request)}>
      <ThreadWorkspaceDialog request={request} />
    </DialogWindow>
  );
}

function ThreadWorkspaceDialog({ request }: { readonly request: ThreadWorkspaceDialogRequest }) {
  const m = useMessages();
  const { thread } = request;
  const gt = useGT();
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => closeThreadWorkspaceDialog(request);
  const submit = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await move({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, target: { type: "scratch" } },
    });
    setPending(false);
    if (result._tag === "Failure") {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`Could not change the workspace.`,
      );
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`Thread workspace updated`,
    });
    close();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup className="max-h-[min(36rem,80dvh)]" showCloseButton={!pending}>
        <DialogHeader className="shrink-0">
          <DialogTitle>
            <T>Continue without project</T>
          </DialogTitle>
          <DialogDescription>
            <T>This thread will continue in an empty folder. Its conversation stays here.</T>
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <DialogPanel>
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          </DialogPanel>
        ) : null}
        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={close} disabled={pending}>
            <T>Cancel</T>
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending ? <T>Saving…</T> : <T>Continue</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
