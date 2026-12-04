import type { ProjectBlocker, ProjectRemovalFailure } from "@t3tools/client-runtime/state/projects";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The summary scrolls only with the app's layout.
import "~/index.css";

import { act, fakeTimers, render } from "../../test/render";
import { RemoveProjectDialog } from "./RemoveProjectDialog";
import type { RemoveProjectRequest } from "./RemoveProjectDialog.logic";

const request: RemoveProjectRequest = {
  name: "Acme",
  threadCount: 2,
  runningThreads: [],
  worktreeDeletion: null,
  keptWorktrees: [],
  checkouts: [
    {
      key: "local:acme",
      location: "Local",
      worktreeName: "this machine",
      workspaceRoot: "/work/acme",
      worktreeRule: "keep",
      threadCount: 2,
    },
  ],
};

const failure: ProjectRemovalFailure = {
  title: "Failed to remove the project",
  cause: "Server unavailable",
  loss: "Some of its threads may already be deleted",
  advice: "Try again to finish",
};

const isRemoveChord = (event: KeyboardEvent) =>
  event.key === "Backspace" && event.shiftKey && event.metaKey;

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function pressRemoveChord(repeat: boolean) {
  await act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Backspace",
        shiftKey: true,
        metaKey: true,
        repeat,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

describe("RemoveProjectDialog", () => {
  const onConfirm = vi.fn();
  const onFollow = vi.fn();
  const dialog = (
    shown: RemoveProjectRequest,
    blockedBy: ProjectBlocker | null = null,
    failed: ProjectRemovalFailure | null = null,
  ) => (
    <RemoveProjectDialog
      request={shown}
      blockedBy={blockedBy}
      pending={false}
      failure={failed}
      confirmShortcutLabel="⇧⌘⌫"
      confirmAriaKeyShortcuts="Shift+Meta+Backspace"
      isConfirmShortcut={isRemoveChord}
      settingsLink={{ projectKey: "acme", onFollow }}
      onCancel={() => {}}
      onConfirm={onConfirm}
    />
  );

  it("leaves Enter on Cancel and confirms only on a fresh press a moment after opening or widening", async () => {
    onConfirm.mockClear();
    // The pause starts as the dialog opens, so the first render already needs the fake clock.
    using _timers = fakeTimers();
    await using screen = await render(dialog(request));
    // Assert synchronously: expect.element polls on timers this test fakes.
    await advance(50);
    expect(page.getByRole("button", { name: "Cancel" }).element()).toHaveFocus();
    const removeProject = page.getByRole("button", { name: "Remove project" }).element();
    expect(removeProject).toHaveAttribute("aria-disabled", "true");
    await pressRemoveChord(false);
    // A double click on whatever opened the dialog can land on Remove too.
    await act(() => (removeProject as HTMLButtonElement).click());
    expect(onConfirm).not.toHaveBeenCalled();
    await advance(450);
    expect(removeProject).not.toHaveAttribute("aria-disabled");
    // The chord may still be held down; its repeats must not confirm either.
    await pressRemoveChord(true);
    expect(onConfirm).not.toHaveBeenCalled();
    await pressRemoveChord(false);
    expect(onConfirm).toHaveBeenCalledOnce();

    // Checkouts that join widen what goes, so Remove pauses, for clicks too, and says so.
    const joined = [
      {
        key: "vps:acme",
        location: "vps",
        worktreeName: "vps",
        workspaceRoot: "/srv/acme",
        worktreeRule: "keep",
        threadCount: 0,
      },
      {
        key: "mini:acme",
        location: "mini",
        worktreeName: "mini",
        workspaceRoot: "/Users/me/acme",
        worktreeRule: "keep",
        threadCount: 0,
      },
    ] as const;
    await screen.rerender(dialog({ ...request, checkouts: [...request.checkouts, ...joined] }));
    const remove = page.getByRole("button", { name: "Remove all 3 checkouts" }).element();
    expect(page.getByText("Now removes all 3 checkouts.").element()).toBeVisible();
    expect(remove).toHaveAttribute("aria-disabled", "true");
    await act(() => (remove as HTMLButtonElement).click());
    await pressRemoveChord(false);
    expect(onConfirm).toHaveBeenCalledOnce();
    await advance(500);
    expect(remove).not.toHaveAttribute("aria-disabled");
    await pressRemoveChord(false);
    expect(onConfirm).toHaveBeenCalledTimes(2);

    // Confirming accepted them, so what a failed removal leaves is not news.
    await screen.rerender(dialog({ ...request, checkouts: joined }));
    await advance(500);
    expect(
      page.getByRole("button", { name: "Remove both checkouts" }).element(),
    ).not.toHaveAttribute("aria-disabled");
    expect(page.getByText(/Now removes/).query()).toBeNull();
    expect(page.getByText(/Now deletes/).query()).toBeNull();

    // A rule that now deletes a checkout's worktrees changes what goes, so Remove pauses and says so.
    const deleting = {
      ...request,
      checkouts: [{ ...joined[0], worktreeRule: "tracked-changes" }, joined[1]],
      worktreeDeletion: { certainty: "possible", keepWhen: "tracked-changes", only: ["vps"] },
    } satisfies RemoveProjectRequest;
    await screen.rerender(dialog(deleting));
    expect(
      page.getByText("Now deletes more thread worktrees on vps, if any.").element(),
    ).toBeVisible();
    const removeBoth = page.getByRole("button", { name: "Remove both checkouts" }).element();
    expect(removeBoth).toHaveAttribute("aria-disabled", "true");
    await advance(500);
    expect(removeBoth).not.toHaveAttribute("aria-disabled");

    // A thread that starts running would be stopped too, so it counts as a change.
    await screen.rerender(
      dialog({ ...deleting, runningThreads: [{ key: "vps:new-thread", title: "New thread" }] }),
    );
    expect(page.getByText('Now stops "New thread".').element()).toBeVisible();
    expect(removeBoth).toHaveAttribute("aria-disabled", "true");
    await advance(500);

    // A new thread gets its real title later; the same thread is not news twice.
    await act(() => (removeBoth as HTMLButtonElement).click());
    const renamed = { key: "vps:new-thread", title: "Fix the login flow" };
    await screen.rerender(dialog({ ...deleting, runningThreads: [renamed] }));
    expect(page.getByText(/Now stops/).query()).toBeNull();

    // Another thread that shares a running thread's title is still another thread to stop.
    const retry = { ...renamed, key: "vps:retry" };
    await screen.rerender(dialog({ ...deleting, runningThreads: [renamed, retry] }));
    expect(page.getByText('Now stops "Fix the login flow".').element()).toBeVisible();
    expect(removeBoth).toHaveAttribute("aria-disabled", "true");
    await advance(500);

    // A thread that arrives, one that finished elsewhere, would be deleted too, so it's news.
    await act(() => (removeBoth as HTMLButtonElement).click());
    const vps = deleting.checkouts[0]!;
    const mini = deleting.checkouts[1]!;
    const arrived = {
      ...deleting,
      runningThreads: [renamed, retry],
      threadCount: request.threadCount + 1,
      checkouts: [{ ...vps, threadCount: 1 }, mini],
    };
    await screen.rerender(dialog(arrived));
    expect(page.getByText("Now deletes 1 more thread.").element()).toBeVisible();
    expect(removeBoth).toHaveAttribute("aria-disabled", "true");
    await advance(500);

    // A failed try takes threads with the checkout it removed, and what arrives after it counts
    // from there, even while the list still shows that checkout.
    await act(() => (removeBoth as HTMLButtonElement).click());
    await screen.rerender(dialog(arrived, null, failure));
    const left = { ...arrived, threadCount: 0, checkouts: [mini] };
    await screen.rerender(dialog(left, null, failure));
    await advance(500);
    const removeLeft = page.getByRole("button", { name: "Remove project" }).element();
    expect(removeLeft).not.toHaveAttribute("aria-disabled");
    await screen.rerender(
      dialog({ ...left, threadCount: 1, checkouts: [{ ...mini, threadCount: 1 }] }, null, failure),
    );
    expect(page.getByText("Now deletes 1 more thread.").element()).toBeVisible();
    expect(removeLeft).toHaveAttribute("aria-disabled", "true");
  });

  it("names the offline machine and confirms only a moment after it connects", async () => {
    onConfirm.mockClear();
    await using screen = await render(dialog(request, { reason: "offline", machines: ["vps"] }));

    await expect
      .element(page.getByText("vps isn't connected. Connect it to remove this project."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Remove project" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await pressRemoveChord(false);
    expect(onConfirm).not.toHaveBeenCalled();

    // Connecting can change the summary, so Remove pauses then too.
    using _timers = fakeTimers();
    await screen.rerender(dialog(request));
    // Assert synchronously: expect.element polls on timers this test fakes.
    expect(page.getByRole("button", { name: "Remove project" }).element()).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await pressRemoveChord(false);
    expect(onConfirm).not.toHaveBeenCalled();
    await advance(500);
    await pressRemoveChord(false);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("stays open when a modified click opens its Settings link elsewhere", async () => {
    const second = { ...request.checkouts[0]!, key: "vps:acme" };
    await using _screen = await render(
      dialog({ ...request, checkouts: [...request.checkouts, second] }),
    );
    const link = page.getByRole("link", { name: "Settings → Projects" }).element();
    window.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await act(() =>
      link.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }),
      ),
    );
    expect(onFollow).not.toHaveBeenCalled();
  });

  // regression: in a window too short for the summary, a checkout that joined and a failure both
  // landed below the fold
  it("scrolls a short window's summary to what is new", async () => {
    const withCheckouts = (count: number) => ({
      ...request,
      checkouts: Array.from({ length: count }, (_, index) => ({
        ...request.checkouts[0]!,
        key: `local:acme-${index}`,
        workspaceRoot: `/work/acme-${index}`,
      })),
    });
    // The desktop app's smallest window.
    await page.viewport(400, 360);
    await using screen = await render(dialog(withCheckouts(4)));
    const closingLine = page.getByText("This can't be undone.");
    await expect.element(closingLine).not.toBeInViewport();

    await screen.rerender(dialog(withCheckouts(5)));
    await expect.element(page.getByText("Now removes all 5 checkouts.")).toBeInViewport();

    await act(() =>
      document.querySelector("[data-slot=alert-dialog-description]")!.scrollTo({ top: 0 }),
    );
    await screen.rerender(dialog(withCheckouts(5), null, failure));
    await expect.element(page.getByText(failure.title)).toBeInViewport();
  });
});
