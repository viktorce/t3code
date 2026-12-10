import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import {
  clearAllProjectThemes,
  getActiveProjectThemeContext,
  setActiveProjectThemeContext,
  setProjectThemeOverride,
} from "../hooks/projectThemeStore";
import { getRenderedThemeSnapshot, setAppearanceMode, setTheme } from "../hooks/useTheme";
import { PROJECT_THEME_ROUTES_STORAGE_KEY } from "../projectThemes";
import type { ThreadRouteTarget } from "../threadRoutes";
import type { Project, Thread } from "../types";
import { makeThreadFixture } from "../test-fixtures";
import { ClearProjectTheme, ProjectThemeSync } from "./ProjectThemeSync";

const state = vi.hoisted(() => ({
  pathname: "/local/thread-a",
  shownTarget: null as ThreadRouteTarget | null,
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  shellStatus: "live" as "live" | "loading" | "idle",
  unreachable: false,
  shownProjectRef: null as { environmentId: EnvironmentId; projectId: ProjectId } | null,
  isLoading: false,
  isUnreachable: false,
}));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useLocation: ({ select }: { select: (location: { pathname: string }) => string }) =>
    select({ pathname: state.pathname }),
}));

vi.mock("../hooks/useShownThreadRouteTarget", () => ({
  useShownThreadRouteTarget: () => ({ shownTarget: state.shownTarget }),
}));

vi.mock("../hooks/useShownThreadProjectRef", () => ({
  useShownThreadProjectRef: () => ({
    projectRef: state.shownProjectRef,
    isLoading: state.isLoading,
    isUnreachable: state.isUnreachable,
  }),
}));

vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readProjects: () => state.projects,
  readVisibleThreadShells: () => state.threads,
  readAllEnvironmentShellsBootstrapped: () => true,
  useProjects: () => state.projects,
  useProject: (ref: { environmentId: EnvironmentId; projectId: ProjectId } | null) =>
    ref
      ? (state.projects.find(
          (project) => project.environmentId === ref.environmentId && project.id === ref.projectId,
        ) ?? null)
      : null,
}));

vi.mock("../state/shell", async (original) => ({
  ...(await original<typeof import("../state/shell")>()),
  useEnvironmentShellStatus: () => state.shellStatus,
}));

vi.mock("../state/presentation", async (original) => {
  const actual = await original<typeof import("../state/presentation")>();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    environmentUnreachableAtom: () => Atom.make(state.unreachable),
  };
});

const ENV_ID = EnvironmentId.make("local");
const PROJ_A: Project = {
  id: ProjectId.make("proj-a"),
  environmentId: ENV_ID,
  title: "Alpha",
  workspaceRoot: "/work/alpha",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  scripts: [],
};
const PROJ_B: Project = {
  id: ProjectId.make("proj-b"),
  environmentId: ENV_ID,
  title: "Beta",
  workspaceRoot: "/work/beta",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-02T00:00:00.000Z",
  scripts: [],
};

function setupProjects() {
  setAppearanceMode("dark");
  setTheme("t3-chat");
  setProjectThemeOverride(["local:/work/alpha"], { themeId: "ocean", label: "Ocean" });
  setProjectThemeOverride(["local:/work/beta"], { themeId: "ember", label: "Ember" });
  state.projects = [PROJ_A, PROJ_B];
  state.threads = [
    makeThreadFixture({
      id: ThreadId.make("thread-a"),
      projectId: PROJ_A.id,
      environmentId: ENV_ID,
      updatedAt: "2026-03-01T10:00:00.000Z",
    }),
  ];
  state.isLoading = false;
  state.isUnreachable = false;
  state.unreachable = false;
}

function cleanup() {
  clearAllProjectThemes();
  setActiveProjectThemeContext(null, undefined, { preserveBootHint: true });
  window.localStorage.removeItem(PROJECT_THEME_ROUTES_STORAGE_KEY);
  setTheme("system");
}

function readRouteHints(): Record<string, string> {
  return JSON.parse(window.localStorage.getItem(PROJECT_THEME_ROUTES_STORAGE_KEY) ?? "{}");
}

describe("ProjectThemeSync", () => {
  it("repaints :root across project switches, keeps the override under Settings, and clears on non-thread routes", async () => {
    using _cleanup = { [Symbol.dispose]: cleanup };
    setupProjects();
    state.pathname = "/local/thread-a";
    state.shownTarget = {
      kind: "server",
      threadRef: { environmentId: ENV_ID, threadId: ThreadId.make("thread-a") },
    };
    state.shownProjectRef = { environmentId: ENV_ID, projectId: PROJ_A.id };

    await using screen = await render(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("ocean");

    state.pathname = "/local/thread-b";
    state.shownTarget = {
      kind: "server",
      threadRef: { environmentId: ENV_ID, threadId: ThreadId.make("thread-b") },
    };
    state.shownProjectRef = { environmentId: ENV_ID, projectId: PROJ_B.id };
    await screen.rerender(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("ember");

    // Settings -> Appearance renders in the global theme so global theme cards preview live,
    // while keeping the underlying thread's boot hint intact.
    state.pathname = "/settings/appearance";
    await screen.rerender(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("t3-chat");
    expect(getRenderedThemeSnapshot().appliedOverrideId).toBeNull();

    // Returning to the thread immediately restores the project's theme override.
    state.pathname = "/local/thread-b";
    await screen.rerender(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("ember");

    state.pathname = "/pull-requests";
    state.shownTarget = null;
    await screen.rerender(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("t3-chat");
    expect(getRenderedThemeSnapshot().appliedOverrideId).toBeNull();
  });

  it("holds the painted theme provisional while loading and preserves boot hints when unreachable or on recovery screens", async () => {
    using _cleanup = { [Symbol.dispose]: cleanup };
    setupProjects();
    state.pathname = "/local/thread-a";
    state.shownTarget = {
      kind: "server",
      threadRef: { environmentId: ENV_ID, threadId: ThreadId.make("thread-a") },
    };
    state.shownProjectRef = { environmentId: ENV_ID, projectId: PROJ_A.id };

    await using screen = await render(<ProjectThemeSync />);
    expect(readRouteHints()["/local/thread-a"]).toBe("local:/work/alpha");

    state.pathname = "/local/thread-loading";
    state.shownTarget = {
      kind: "server",
      threadRef: { environmentId: ENV_ID, threadId: ThreadId.make("thread-loading") },
    };
    state.shownProjectRef = null;
    state.isLoading = true;
    await screen.rerender(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("ocean");
    expect(getActiveProjectThemeContext()?.provisional).toBe(true);

    // Temporary host unreachability resets :root without erasing the thread's boot hint.
    state.pathname = "/local/thread-a";
    state.shownTarget = {
      kind: "server",
      threadRef: { environmentId: ENV_ID, threadId: ThreadId.make("thread-a") },
    };
    state.isLoading = false;
    state.isUnreachable = true;
    await screen.rerender(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("t3-chat");
    expect(readRouteHints()["/local/thread-a"]).toBe("local:/work/alpha");

    // ClearProjectTheme on recovery screens also preserves the thread's boot hint.
    state.pathname = "/local/thread-a";
    state.shownTarget = {
      kind: "server",
      threadRef: { environmentId: ENV_ID, threadId: ThreadId.make("thread-a") },
    };
    state.isUnreachable = false;
    state.shownProjectRef = { environmentId: ENV_ID, projectId: PROJ_A.id };
    await screen.rerender(<ProjectThemeSync />);
    expect(document.documentElement.dataset.themeId).toBe("ocean");
    await screen.rerender(<ClearProjectTheme />);
    expect(document.documentElement.dataset.themeId).toBe("t3-chat");
    expect(readRouteHints()["/local/thread-a"]).toBe("local:/work/alpha");
  });
});
