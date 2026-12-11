import {
  ContextHandoffId,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  type OrchestrationV2ThreadProjection,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  resolveHandoffEndpoints,
  resolveModelSwitchChange,
  resolvePendingHandoff,
  type HandoffTimelineRun,
} from "./handoff.ts";

const from = ProviderInstanceId.make("codex_personal");
const to = ProviderInstanceId.make("claudeAgent");
const run = (
  id: string,
  ordinal: number,
  instanceId: ProviderInstanceId,
  model: string,
): HandoffTimelineRun => ({
  id: RunId.make(id),
  ordinal,
  providerInstanceId: instanceId,
  modelSelection: { instanceId, model },
});

const projection = {
  runs: [
    {
      ...run("source", 1, from, "source"),
      status: "completed",
      contextHandoffId: null,
      startedAt: "2026-10-11T00:00:00Z",
    },
  ],
  visibleTurnItems: [{ item: { type: "user_message" } }],
} as unknown as OrchestrationV2ThreadProjection;

describe("pending context handoff", () => {
  it("appears on selection, updates the destination, and disappears on returning", () => {
    expect(resolvePendingHandoff(projection, { instanceId: to, model: "first" }, [])).toEqual({
      from: [{ instanceId: from, model: "source" }],
      to: { instanceId: to, model: "first" },
    });
    expect(
      resolvePendingHandoff(projection, { instanceId: to, model: "second" }, [])?.to.model,
    ).toBe("second");
    expect(resolvePendingHandoff(projection, { instanceId: from, model: "source" }, [])).toBeNull();
    expect(resolvePendingHandoff(projection, { instanceId: from, model: "other" }, [])).toBeNull();
  });

  it("is none for a fresh session until its run starts", () => {
    const selection = { instanceId: to, model: "first" };
    // Armed by /clear, before the send.
    expect(resolvePendingHandoff(projection, selection, [], true)).toBeNull();
    const fresh = {
      ...run("fresh", 2, to, "first"),
      status: "starting",
      contextHandoffId: null,
      startedAt: null,
      freshContext: true,
    };
    const sent = {
      ...projection,
      runs: [...projection.runs, fresh],
    } as unknown as typeof projection;
    expect(resolvePendingHandoff(sent, selection, [])).toBeNull();
    // Cancelled before it started, it sent nothing, so the old conversation is still handed off.
    const cancelled = {
      ...projection,
      runs: [...projection.runs, { ...fresh, status: "cancelled" }],
    } as unknown as typeof projection;
    expect(resolvePendingHandoff(cancelled, selection, [])?.from).toEqual([
      { instanceId: from, model: "source" },
    ]);
    // A scheduled task's fresh run leaves the thread's conversation to hand off.
    const scheduled = {
      runs: sent.runs,
      visibleTurnItems: [
        ...projection.visibleTurnItems,
        { item: { type: "user_message", runId: fresh.id, scheduledTaskId: "task" } },
      ],
    } as unknown as typeof projection;
    expect(resolvePendingHandoff(scheduled, selection, [])?.from).toEqual([
      { instanceId: from, model: "source" },
    ]);
    // Once it starts, a switch away from it hands its conversation off as usual.
    const started = {
      ...projection,
      runs: [...projection.runs, { ...fresh, startedAt: "2026-10-11T00:01:00Z" }],
    } as unknown as typeof projection;
    expect(resolvePendingHandoff(started, { instanceId: from, model: "source" }, [])?.from).toEqual(
      [{ instanceId: to, model: "first" }],
    );
  });

  it("handles Model -> Team, Team -> Team, Team -> Model, and same-team continuation switches", () => {
    const teamA = { id: "team-a", name: "Team A" };
    const teamB = { id: "team-b", name: "Team B" };
    // Model -> Team on the same provider triggers a pending handoff.
    expect(
      resolvePendingHandoff(projection, { instanceId: from, model: "source" }, [], false, teamA),
    ).toEqual({
      from: [{ instanceId: from, model: "source" }],
      to: { instanceId: from, model: "source", team: teamA },
    });
    // `/clear` suppresses the pending handoff even when switching to a team.
    expect(
      resolvePendingHandoff(projection, { instanceId: from, model: "source" }, [], true, teamA),
    ).toBeNull();

    const teamAProjection = {
      ...projection,
      runs: [
        {
          ...projection.runs[0]!,
          team: teamA,
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    // Omitted `pendingTeam` (unaware client) keeps the active team without a pending handoff.
    expect(
      resolvePendingHandoff(teamAProjection, { instanceId: from, model: "source" }, [], false),
    ).toBeNull();
    // Same team on the same provider does not hand off.
    expect(
      resolvePendingHandoff(
        teamAProjection,
        { instanceId: from, model: "source" },
        [],
        false,
        teamA,
      ),
    ).toBeNull();
    // Same team across a different provider continuation group does hand off.
    expect(
      resolvePendingHandoff(teamAProjection, { instanceId: to, model: "other" }, [], false, teamA),
    ).toEqual({
      from: [{ instanceId: from, model: "source", team: teamA }],
      to: { instanceId: to, model: "other", team: teamA },
    });
    // Team -> Team on the same provider hands off.
    expect(
      resolvePendingHandoff(
        teamAProjection,
        { instanceId: from, model: "source" },
        [],
        false,
        teamB,
      ),
    ).toEqual({
      from: [{ instanceId: from, model: "source", team: teamA }],
      to: { instanceId: from, model: "source", team: teamB },
    });
    // Team -> Model on the same provider hands off and omits `to.team`.
    expect(
      resolvePendingHandoff(
        teamAProjection,
        { instanceId: from, model: "source" },
        [],
        false,
        null,
      ),
    ).toEqual({
      from: [{ instanceId: from, model: "source", team: teamA }],
      to: { instanceId: from, model: "source" },
    });
  });

  it("resolves team endpoints on committed handoff items", () => {
    const teamA = { id: "team-a", name: "Team A" };
    const teamB = { id: "team-b", name: "Team B" };
    const baseItem = {
      runId: RunId.make("run:2"),
      contextHandoffId: ContextHandoffId.make("handoff:1"),
      fromProviderThreadIds: [ProviderThreadId.make("pt:1")],
      toProviderThreadId: ProviderThreadId.make("pt:2"),
      fromProviderInstanceIds: [from],
      toProviderInstanceId: from,
      fromModelSelections: [{ instanceId: from, model: "source" }],
      toModel: "source",
    };
    expect(resolveHandoffEndpoints({ ...baseItem, fromTeams: [teamA], toTeam: teamB }, [])).toEqual(
      {
        from: [{ instanceId: from, model: "source", team: teamA }],
        to: { instanceId: from, model: "source", team: teamB },
      },
    );
    expect(resolveHandoffEndpoints({ ...baseItem, fromTeams: [teamA] }, [])).toEqual({
      from: [{ instanceId: from, model: "source", team: teamA }],
      to: { instanceId: from, model: "source" },
    });
    expect(resolveHandoffEndpoints({ ...baseItem, toTeam: teamA }, [])).toEqual({
      from: [{ instanceId: from, model: "source" }],
      to: { instanceId: from, model: "source", team: teamA },
    });
  });
});

describe("model switch change", () => {
  const selection = (model: string, options?: Record<string, string>) => ({
    instanceId: from,
    model,
    ...(options === undefined
      ? {}
      : { options: Object.entries(options).map(([id, value]) => ({ id, value })) }),
  });
  const providers = [
    {
      instanceId: from,
      models: ["gpt", "mini"].map((slug) => ({
        slug,
        capabilities: {
          optionDescriptors: [
            { id: "serviceTier", type: "select", options: [{ id: "fast", label: "Fast" }] },
            {
              id: "thought_level",
              type: "select",
              role: "reasoning",
              options: [
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      })),
    },
  ] as unknown as ServerProvider[];

  it("shows only what changed, reading an unset effort as the default", () => {
    expect(
      resolveModelSwitchChange(
        { from: selection("gpt"), to: selection("gpt", { thought_level: "high" }) },
        providers,
      ),
    ).toEqual({ modelChanged: false, effort: { from: "Medium", to: "High" } });
    expect(
      resolveModelSwitchChange({ from: selection("gpt"), to: selection("mini") }, providers),
    ).toEqual({ modelChanged: true, effort: null });
  });

  it("labels the default variant sentinel when the catalog lacks the model", () => {
    expect(
      resolveModelSwitchChange(
        {
          from: selection("retired", { variant: "t3:default" }),
          to: selection("retired", { variant: "high" }),
        },
        providers,
      ),
    ).toEqual({ modelChanged: false, effort: { from: "Default", to: "high" } });
  });
});
