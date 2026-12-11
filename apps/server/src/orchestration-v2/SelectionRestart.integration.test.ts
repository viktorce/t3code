import { assert, expect, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Team,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  type RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const driver = ProviderDriverKind.make("codex");
const providerInstanceId = ProviderInstanceId.make("codex-restart-test");
const initialSelection = {
  instanceId: providerInstanceId,
  model: "restart-model-a",
} satisfies ModelSelection;
const replacementSelection = {
  instanceId: providerInstanceId,
  model: "restart-model-b",
} satisfies ModelSelection;
const modelSwitches = (projection: OrchestrationV2ThreadProjection) =>
  projection.turnItems.flatMap((item) =>
    item.type === "user_message" && item.modelSwitch !== undefined ? [item.modelSwitch] : [],
  );
const pooledCapabilities: OrchestrationV2ProviderCapabilities = CodexProviderCapabilitiesV2;
const exclusiveCapabilities: OrchestrationV2ProviderCapabilities = {
  ...CodexProviderCapabilitiesV2,
  sessions: {
    ...CodexProviderCapabilitiesV2.sessions,
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: false,
  },
};

interface ActiveTurn {
  readonly input: ProviderAdapter.ProviderAdapterV2TurnInput;
  readonly providerTurnId: ProviderTurnId;
}

interface RestartAdapterState {
  readonly activeTurn: ActiveTurn | null;
  readonly opened: ReadonlyArray<{
    readonly model: string | null;
    readonly cwd: string | null;
  }>;
  readonly started: ReadonlyArray<{
    readonly model: string;
    readonly cwd: string | null;
    readonly attemptId: string;
  }>;
  readonly closedSessionCount: number;
  readonly failedReplacementOpen: boolean;
}

function makeRestartAdapter(
  state: Ref.Ref<RestartAdapterState>,
  sessionCapabilities: OrchestrationV2ProviderCapabilities = pooledCapabilities,
  providerInstanceId = initialSelection.instanceId,
): ProviderAdapter.ProviderAdapterV2["Service"] {
  return {
    instanceId: providerInstanceId,
    driver,
    getCapabilities: () => Effect.succeed(sessionCapabilities),
    planSelectionTransition: ({ current, target }) =>
      Effect.succeed(
        current.model === target.model
          ? ({ type: "apply_on_next_turn" } as const)
          : ({ type: "restart_session" } as const),
      ),
    openSession: (sessionInput) =>
      Effect.gen(function* () {
        const failThisOpen = yield* Ref.modify(state, (current) => {
          const shouldFail =
            sessionInput.modelSelection.model === replacementSelection.model &&
            !current.failedReplacementOpen;
          return [
            shouldFail,
            {
              ...current,
              failedReplacementOpen: current.failedReplacementOpen || shouldFail,
              opened: [
                ...current.opened,
                {
                  model: sessionInput.modelSelection.model,
                  cwd: sessionInput.runtimePolicy.cwd,
                },
              ],
            },
          ] as const;
        });
        if (failThisOpen) {
          return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
            driver,
            providerSessionId: sessionInput.providerSessionId,
            cause: "simulated replacement open failure",
          });
        }

        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        const now = yield* DateTime.now;
        const providerSession: OrchestrationV2ProviderSession = {
          id: sessionInput.providerSessionId,
          driver,
          providerInstanceId,
          status: "ready",
          cwd: sessionInput.runtimePolicy.cwd ?? "/fallback",
          model: sessionInput.modelSelection.model,
          capabilities: sessionCapabilities,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        };
        yield* Effect.addFinalizer(() =>
          Ref.update(state, (current) => ({
            ...current,
            closedSessionCount: current.closedSessionCount + 1,
          })),
        );

        const publishTerminal = (active: ActiveTurn, status: "completed" | "interrupted") =>
          Effect.gen(function* () {
            const occurredAt = yield* DateTime.now;
            yield* Queue.offer(events, {
              type: "provider_turn.updated",
              driver,
              providerTurn: {
                id: active.providerTurnId,
                providerThreadId: active.input.providerThread.id,
                nodeId: active.input.rootNodeId,
                runAttemptId: active.input.attemptId,
                nativeTurnRef: {
                  driver,
                  nativeId: `native:${active.providerTurnId}`,
                  strength: "strong",
                },
                ordinal: active.input.providerTurnOrdinal,
                status,
                startedAt: occurredAt,
                completedAt: occurredAt,
              },
            });
            yield* Queue.offer(events, {
              type: "turn.terminal",
              driver,
              providerThreadId: active.input.providerThread.id,
              providerTurnId: active.providerTurnId,
              runOrdinal: active.input.runOrdinal,
              status,
              failure: null,
              threadDisposition: "reusable",
            });
          });

        return {
          instanceId: providerInstanceId,
          driver,
          providerSessionId: sessionInput.providerSessionId,
          providerSession,
          events: Stream.fromQueue(events),
          ensureThread: (threadInput) =>
            Effect.gen(function* () {
              const createdAt = yield* DateTime.now;
              return {
                id: ProviderThreadId.make(`provider-thread:${threadInput.threadId}`),
                driver,
                providerInstanceId,
                providerSessionId: sessionInput.providerSessionId,
                appThreadId: threadInput.threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver,
                  nativeId: `native-thread:${threadInput.threadId}`,
                  strength: "strong",
                },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                createdAt,
                updatedAt: createdAt,
              } satisfies OrchestrationV2ProviderThread;
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (input) =>
            Effect.gen(function* () {
              yield* Ref.update(state, (current) => ({
                ...current,
                started: [
                  ...current.started,
                  {
                    model: input.modelSelection.model,
                    cwd: input.runtimePolicy.cwd,
                    attemptId: input.attemptId,
                  },
                ],
              }));
              const active = {
                input,
                providerTurnId: ProviderTurnId.make(`provider-turn:${input.attemptId}`),
              } satisfies ActiveTurn;
              if (input.modelSelection.model === initialSelection.model) {
                const occurredAt = yield* DateTime.now;
                yield* Ref.update(state, (current) => ({ ...current, activeTurn: active }));
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn: {
                    id: active.providerTurnId,
                    providerThreadId: input.providerThread.id,
                    nodeId: input.rootNodeId,
                    runAttemptId: input.attemptId,
                    nativeTurnRef: {
                      driver,
                      nativeId: `native:${active.providerTurnId}`,
                      strength: "strong",
                    },
                    ordinal: input.providerTurnOrdinal,
                    status: "running",
                    startedAt: occurredAt,
                    completedAt: null,
                  },
                });
                return;
              }
              yield* publishTerminal(active, "completed");
            }),
          steerTurn: () => Effect.void,
          interruptTurn: () =>
            Effect.gen(function* () {
              const active = (yield* Ref.get(state)).activeTurn;
              if (active !== null) {
                const updatedAt = yield* DateTime.now;
                yield* Queue.offer(events, {
                  type: "provider_thread.updated",
                  driver,
                  providerThread: {
                    ...active.input.providerThread,
                    status: "idle",
                    updatedAt,
                  },
                });
                yield* publishTerminal(active, "interrupted");
                yield* Ref.update(state, (current) => ({ ...current, activeTurn: null }));
              }
            }),
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused readThreadSnapshot"),
          rollbackThread: () => Effect.die("unused rollbackThread"),
          forkThread: () => Effect.die("unused forkThread"),
        };
      }),
  };
}

it.live("retries a failed selection restart session open before completing", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("selection-restart-lifecycle");
    const threadId = ThreadId.make("thread:selection-restart-lifecycle");
    const state = yield* Ref.make<RestartAdapterState>({
      activeTurn: null,
      opened: [],
      started: [],
      closedSessionCount: 0,
      failedReplacementOpen: false,
    });
    const layerRegistry = ProviderAdapterRegistry.layerSingle(makeRestartAdapter(state));

    const result = yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const eventSink = yield* EventSink.EventSinkV2;

      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:selection-restart:create"),
        threadId,
        projectId: ProjectId.make("project:selection-restart"),
        title: "Selection restart",
        modelSelection: initialSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
      });
      const running = yield* eventSink
        .stream({
          threadId,
          afterSequence: yield* eventSink.latestSequence({ threadId }),
        })
        .pipe(
          Stream.map((stored) => stored.event),
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:selection-restart:first"),
        threadId,
        messageId: MessageId.make("message:selection-restart:first"),
        text: "first",
        attachments: [],
        modelSelection: initialSelection,
        dispatchMode: { type: "start_immediately" },
      });
      yield* Fiber.join(running);
      yield* worker.drain();
      const activeProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.isTrue(activeProjection.providerTurns.some((turn) => turn.status === "running"));
      const activeRunId = activeProjection.runs[0]?.id;
      if (activeRunId === undefined) {
        return yield* Effect.die("active restart test run is missing");
      }

      const completed = yield* eventSink
        .stream({
          threadId,
          afterSequence: yield* eventSink.latestSequence({ threadId }),
        })
        .pipe(
          Stream.map((stored) => stored.event),
          Stream.filter(
            (event) => event.type === "run.updated" && event.payload.status === "completed",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:selection-restart:second"),
        threadId,
        messageId: MessageId.make("message:selection-restart:second"),
        text: "second",
        attachments: [],
        modelSelection: replacementSelection,
        dispatchMode: { type: "restart_active", targetRunId: activeRunId },
      });
      yield* Fiber.join(completed);
      yield* worker.drain();
      return {
        projection: yield* orchestrator.getThreadProjection(threadId),
        captured: yield* Ref.get(state),
      };
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: "selection-restart-lifecycle" },
          layerRegistry,
        ),
      ),
    );
    const { projection, captured } = result;

    assert.lengthOf(projection.runs, 1);
    assert.lengthOf(projection.attempts, 2);
    assert.deepEqual(
      projection.attempts.map((attempt) => attempt.status),
      ["superseded", "completed"],
    );
    assert.deepEqual(
      projection.providerTurns.map((turn) => turn.status),
      ["interrupted", "completed"],
    );
    assert.isFalse(
      projection.turnItems.some(
        (item) => item.type === "run_interrupt_request" || item.type === "run_interrupt_result",
      ),
      "selection restart supersede must not project hard-Stop interrupt items",
    );
    assert.equal(projection.runs.at(-1)?.modelSelection.model, replacementSelection.model);
    assert.deepEqual(modelSwitches(projection), [
      { from: initialSelection, to: replacementSelection },
    ]);
    assert.equal(projection.runs.at(-1)?.status, "completed");
    assert.isTrue(captured.failedReplacementOpen);
    assert.equal(captured.closedSessionCount, 0);
    assert.deepEqual(
      captured.opened.map((open) => [open.model, open.cwd]),
      [
        [initialSelection.model, cwd],
        [replacementSelection.model, cwd],
        [replacementSelection.model, cwd],
      ],
    );
    assert.deepEqual(
      captured.started.map((turn) => [turn.model, turn.cwd]),
      [
        [initialSelection.model, cwd],
        [replacementSelection.model, cwd],
      ],
    );
    assert.notEqual(
      projection.providerSessions[0]?.id,
      projection.providerThreads[0]?.providerSessionId,
    );
    assert.equal(
      projection.providerThreads[0]?.providerSessionId,
      projection.providerSessions.find((session) => session.model === replacementSelection.model)
        ?.id,
    );
  }),
);

// regression: #22971 an exclusive session closes on detach; that failed the run and held the queue
it.live.each(["pooled", "exclusive"] as const)(
  "a workspace handoff on a %s session completes its run and starts the queued continuation",
  (mode) =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace(`workspace-handoff-${mode}`);
      const handoffCwd = yield* checkpointWorkspace(`workspace-handoff-${mode}-target`);
      const threadId = ThreadId.make(`thread:workspace-handoff:${mode}`);
      const state = yield* Ref.make<RestartAdapterState>({
        activeTurn: null,
        opened: [],
        started: [],
        closedSessionCount: 0,
        failedReplacementOpen: false,
      });
      const base = makeRestartAdapter(
        state,
        mode === "pooled" ? pooledCapabilities : exclusiveCapabilities,
      );
      const handoffToolId = TurnItemId.make(`turn-item:workspace-handoff:${mode}:tool`);
      // A session that closes on detach is never asked to interrupt: Claude's cannot answer.
      // Its turn is inside the handoff's own tool call, which the closed session never ends.
      const adapter: ProviderAdapter.ProviderAdapterV2["Service"] =
        mode === "pooled"
          ? base
          : {
              ...base,
              openSession: (input) =>
                Effect.gen(function* () {
                  const session = yield* base.openSession(input);
                  const toolEvents =
                    yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
                  return {
                    ...session,
                    events: Stream.merge(session.events, Stream.fromQueue(toolEvents)),
                    startTurn: (turn) =>
                      Effect.gen(function* () {
                        yield* session.startTurn(turn);
                        const now = yield* DateTime.now;
                        yield* Queue.offer(toolEvents, {
                          type: "turn_item.updated",
                          driver,
                          turnItem: {
                            id: handoffToolId,
                            type: "dynamic_tool",
                            threadId: turn.threadId,
                            runId: turn.runId,
                            nodeId: turn.rootNodeId,
                            providerThreadId: turn.providerThread.id,
                            providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                            nativeItemRef: null,
                            parentItemId: null,
                            ordinal: 1,
                            status: "running",
                            title: "t3_worktree_handoff",
                            toolName: "t3-code.t3_worktree_handoff",
                            input: {},
                            output: null,
                            startedAt: now,
                            completedAt: null,
                            updatedAt: now,
                          },
                        });
                      }),
                    interruptTurn: () => Effect.die("an exclusive handoff must not interrupt"),
                  };
                }),
            };
      const layerRegistry = ProviderAdapterRegistry.layerSingle(adapter);

      const projection = yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const eventSink = yield* EventSink.EventSinkV2;

        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("command:workspace-handoff:create"),
          threadId,
          projectId: ProjectId.make("project:workspace-handoff"),
          title: "Workspace handoff",
          modelSelection: initialSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
        });
        const running = yield* eventSink
          .stream({
            threadId,
            afterSequence: yield* eventSink.latestSequence({ threadId }),
          })
          .pipe(
            Stream.map((stored) => stored.event),
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("command:workspace-handoff:first"),
          threadId,
          messageId: MessageId.make("message:workspace-handoff:first"),
          text: "move to a worktree",
          attachments: [],
          modelSelection: initialSelection,
          dispatchMode: { type: "start_immediately" },
        });
        yield* Fiber.join(running);
        yield* worker.drain();

        const settled = yield* eventSink
          .stream({
            threadId,
            afterSequence: yield* eventSink.latestSequence({ threadId }),
          })
          .pipe(
            Stream.map((stored) => stored.event),
            Stream.filter(
              (event) =>
                event.type === "run.updated" &&
                event.payload.status !== "running" &&
                event.payload.status !== "queued" &&
                event.payload.status !== "starting",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
        // The continuation starts from an async run.updated reaction, which drain alone does not await.
        const continuationRunning = yield* eventSink
          .stream({
            threadId,
            afterSequence: yield* eventSink.latestSequence({ threadId }),
          })
          .pipe(
            Stream.map((stored) => stored.event),
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
        // What t3_worktree_handoff dispatches while the calling turn is still running.
        const bound = yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("command:workspace-handoff:rebind"),
          threadId,
          branch: "repro-handoff",
          worktreePath: handoffCwd,
          continuation: {
            messageId: MessageId.make("message:workspace-handoff:continuation"),
            text: "continue in the worktree",
          },
        });
        // The detach can settle the run at once, so its follow-up must exist in the same commit.
        assert.deepEqual(
          bound.storedEvents.flatMap(({ event }) =>
            event.type === "run.created" ? [event.payload.status] : [],
          ),
          ["queued"],
        );
        yield* Fiber.join(settled);
        yield* Fiber.join(continuationRunning);
        yield* worker.drain();
        return yield* orchestrator.getThreadProjection(threadId);
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerWithRegistry(
            { name: `workspace-handoff-${mode}` },
            layerRegistry,
          ),
        ),
      );

      assert.equal(projection.thread.worktreePath, handoffCwd);
      assert.equal(projection.runs[0]?.status, "completed");
      assert.isNotNull(projection.runs[0]?.checkpointId ?? null);
      assert.isFalse(
        projection.turnItems.some(
          (item) => item.type === "run_interrupt_result" || item.type === "error",
        ),
        "an intentional workspace handoff must not project an interrupt result or a failure",
      );
      if (mode === "exclusive") {
        // regression: #39410 the handoff's tool call stayed running after its session closed.
        assert.equal(
          projection.turnItems.find((item) => item.id === handoffToolId)?.status,
          "interrupted",
        );
      }
      assert.deepEqual(
        (yield* Ref.get(state)).started.map((turn) => turn.cwd),
        [cwd, handoffCwd],
      );
    }),
);

it.live("Stop during a restart interrupts the turn the restart could not stop", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("selection-restart-stop");
    const threadId = ThreadId.make("thread:selection-restart-stop");
    const state = yield* Ref.make<RestartAdapterState>({
      activeTurn: null,
      opened: [],
      started: [],
      closedSessionCount: 0,
      failedReplacementOpen: false,
    });
    const base = makeRestartAdapter(state);
    // A wedged provider ignores the restart's soft cancel; only Stop ends its turn.
    const adapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
      ...base,
      openSession: (input) =>
        base.openSession(input).pipe(
          Effect.map((session) => ({
            ...session,
            interruptTurn: (interrupt: ProviderAdapter.ProviderAdapterV2InterruptInput) =>
              interrupt.requestRuntimeRestart === true
                ? session.interruptTurn(interrupt)
                : Effect.never,
          })),
        ),
    };

    const result = yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const running = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:selection-restart-stop:create"),
        threadId,
        projectId: ProjectId.make("project:selection-restart-stop"),
        title: "Stop during restart",
        modelSelection: initialSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:selection-restart-stop:first"),
        threadId,
        messageId: MessageId.make("message:selection-restart-stop:first"),
        text: "first",
        attachments: [],
        modelSelection: initialSelection,
        dispatchMode: { type: "start_immediately" },
      });
      yield* worker.drain();
      yield* Fiber.join(running);
      const runId = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!.id;

      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:selection-restart-stop:steer"),
        threadId,
        messageId: MessageId.make("message:selection-restart-stop:steer"),
        text: "Are you still going?",
        attachments: [],
        modelSelection: initialSelection,
        dispatchMode: { type: "restart_active", targetRunId: runId },
      });
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make("command:selection-restart-stop:stop"),
        threadId,
        runId,
      });
      yield* worker.drain();
      return {
        projection: yield* orchestrator.getThreadProjection(threadId),
        captured: yield* Ref.get(state),
      };
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: "selection-restart-stop" },
          ProviderAdapterRegistry.layerSingle(adapter),
        ),
      ),
    );

    assert.isNull(result.captured.activeTurn);
    assert.lengthOf(result.captured.started, 1);
    assert.equal(result.projection.runs[0]?.status, "interrupted");
    assert.deepEqual(
      result.projection.providerTurns.map((turn) => turn.status),
      ["interrupted"],
    );
  }),
);

const accountSwitchModes = [
  "active",
  "idle",
  "selection-command",
  "pooled",
  "separate-home",
  "active-separate-home",
] as const;

it.live.each(accountSwitchModes)(
  "preserves native history only for compatible account switches (%s)",
  (mode) =>
    Effect.gen(function* () {
      const name = `shared-home-${mode}`;
      const active = mode === "active" || mode === "active-separate-home";
      const separateHome = mode === "separate-home" || mode === "active-separate-home";
      const cwd = yield* checkpointWorkspace(name);
      const threadId = ThreadId.make(`thread:${name}`);
      const targetId = ProviderInstanceId.make("codex-shadow-account");
      const state = yield* Ref.make<RestartAdapterState>({
        activeTurn: null,
        opened: [],
        started: [],
        closedSessionCount: 0,
        failedReplacementOpen: true,
      });
      const resumes: Array<{
        instanceId: ProviderInstanceId;
        nativeId: string | null | undefined;
      }> = [];
      const messages: string[] = [];
      const capabilities = mode === "pooled" ? pooledCapabilities : exclusiveCapabilities;
      const adapters = [providerInstanceId, targetId].map((instanceId) => {
        const base = makeRestartAdapter(state, capabilities, instanceId);
        return {
          ...base,
          openSession: (input) =>
            base.openSession(input).pipe(
              Effect.map((session) => ({
                ...session,
                resumeThread: (input) =>
                  Effect.gen(function* () {
                    resumes.push({
                      instanceId,
                      nativeId: input.providerThread.nativeThreadRef?.nativeId,
                    });
                    return yield* session.resumeThread(input);
                  }),
                startTurn: (input) =>
                  Effect.gen(function* () {
                    messages.push(input.message.text);
                    yield* session.startTurn(input);
                  }),
              })),
            ),
        } satisfies ProviderAdapter.ProviderAdapterV2["Service"];
      });
      const layerRegistry = Layer.succeed(ProviderAdapterRegistry.ProviderAdapterRegistryV2, {
        get: (instanceId) =>
          Effect.succeed(adapters.find((adapter) => adapter.instanceId === instanceId)!),
        list: () => Effect.succeed([providerInstanceId, targetId]),
        getMetadata: (instanceId) =>
          Effect.succeed({
            driver,
            continuationKey: separateHome ? `codex:home:/${instanceId}` : "codex:home:/shared",
            enabled: true,
            capabilities,
          }),
      });
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const selection = {
          ...initialSelection,
          model: active ? initialSelection.model : "complete",
        };
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${name}:create`),
          threadId,
          projectId: ProjectId.make(`project:${name}`),
          title: name,
          modelSelection: selection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        const dispatch = (step: string, modelSelection: ModelSelection, targetRunId?: RunId) =>
          Effect.gen(function* () {
            const terminal = yield* orchestrator.streamDomainEvents.pipe(
              Stream.filter((event) =>
                active && step === "first"
                  ? event.type === "provider-turn.updated" && event.payload.status === "running"
                  : event.type === "run.updated" && event.payload.status === "completed",
              ),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkScoped,
            );
            yield* orchestrator.dispatch({
              type: "message.dispatch",
              commandId: CommandId.make(`${name}:${step}`),
              threadId,
              messageId: MessageId.make(`${name}:${step}`),
              text: step,
              attachments: [],
              modelSelection,
              dispatchMode:
                targetRunId === undefined
                  ? { type: "start_immediately" }
                  : { type: "restart_active", targetRunId },
              createdBy: "user",
              creationSource: "web",
            });
            yield* worker.drain();
            yield* Fiber.join(terminal);
            yield* worker.drain();
            return yield* orchestrator.getThreadProjection(threadId);
          });
        const first = yield* dispatch("first", selection);
        const originalThread = first.providerThreads.find(
          (thread) => thread.id === first.thread.activeProviderThreadId,
        )!;
        const targetSelection = { instanceId: targetId, model: "complete" };
        if (mode === "selection-command") {
          yield* orchestrator.dispatch({
            type: "provider.switch",
            commandId: CommandId.make(`${name}:switch`),
            threadId,
            modelSelection: targetSelection,
          });
          yield* worker.drain();
        }
        const second = yield* dispatch(
          "second",
          targetSelection,
          active ? first.runs[0]!.id : undefined,
        );
        const targetThread = second.providerThreads.find(
          (thread) => thread.id === second.thread.activeProviderThreadId,
        )!;
        if (separateHome) {
          assert.notEqual(targetThread.id, originalThread.id);
          assert.lengthOf(second.contextHandoffs, 1);
          assert.deepEqual(
            second.turnItems.flatMap((item) =>
              item.type === "handoff" ? [item.contextHandoffId] : [],
            ),
            [second.contextHandoffs[0]!.id],
          );
          assert.lengthOf(second.contextTransfers, 1);
          assert.isEmpty(resumes);
          assert.notEqual(messages[1], "second");
          return;
        }
        assert.equal(targetThread.id, originalThread.id);
        assert.deepEqual(targetThread.nativeThreadRef, originalThread.nativeThreadRef);
        assert.equal(targetThread.providerInstanceId, targetId);
        assert.notEqual(targetThread.providerSessionId, originalThread.providerSessionId);
        assert.isEmpty(second.contextHandoffs);
        assert.isEmpty(second.contextTransfers);
        assert.deepEqual(resumes, [
          { instanceId: targetId, nativeId: originalThread.nativeThreadRef?.nativeId },
        ]);
        assert.deepEqual(messages, ["first", "second"]);
        assert.equal((yield* Ref.get(state)).closedSessionCount, mode === "pooled" ? 0 : 1);
        if (mode === "pooled") {
          assert.isFalse(
            second.providerSessions.some(
              (session) => session.id === originalThread.providerSessionId,
            ),
          );
        }
        const third = yield* dispatch("third", { ...selection, model: "complete" });
        const returnedThread = third.providerThreads.find(
          (thread) => thread.id === third.thread.activeProviderThreadId,
        )!;
        assert.equal(returnedThread.id, originalThread.id);
        assert.deepEqual(returnedThread.nativeThreadRef, originalThread.nativeThreadRef);
        assert.equal(returnedThread.providerInstanceId, providerInstanceId);
        assert.isEmpty(third.contextHandoffs);
        assert.deepEqual(messages, ["first", "second", "third"]);
      }).pipe(Effect.provide(ProviderReplayHarness.layerWithRegistry({ name }, layerRegistry)));
    }),
);

const withTeamHandoffHarness = <A, E>(
  name: string,
  options: {
    readonly extraInstanceIds?: ReadonlyArray<ProviderInstanceId>;
    readonly nativeInjectInstanceIds?: ReadonlyArray<ProviderInstanceId>;
    readonly initialMessage?: {
      readonly text: string;
      readonly team?: OrchestrationV2Team;
    };
  },
  body: (ctx: {
    readonly threadId: ThreadId;
    readonly defaultSelection: ModelSelection;
    readonly orchestrator: Orchestrator.OrchestratorV2["Service"];
    readonly worker: EffectWorker.OrchestrationEffectWorkerV2["Service"];
    readonly messages: ReadonlyArray<string>;
    readonly getInjectedHistoryCount: () => number;
    readonly send: (
      step: string,
      sendOptions?: {
        readonly text?: string;
        readonly modelSelection?: ModelSelection;
        readonly team?: OrchestrationV2Team | null;
        readonly freshContext?: boolean;
        readonly senderThreadId?: ThreadId;
      },
    ) => Effect.Effect<OrchestrationV2ThreadProjection>;
    readonly awaitCompletedRun: (
      runId?: RunId,
    ) => Effect.Effect<Fiber.Fiber<void, never>, never, import("effect/Scope").Scope>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace(name);
    const threadId = ThreadId.make(`thread:${name}`);
    const instanceIds = [providerInstanceId, ...(options.extraInstanceIds ?? [])];
    const nativeInjectSet = new Set(options.nativeInjectInstanceIds ?? []);
    const state = yield* Ref.make<RestartAdapterState>({
      activeTurn: null,
      opened: [],
      started: [],
      closedSessionCount: 0,
      failedReplacementOpen: true,
    });
    const messages: string[] = [];
    let injectedHistoryCount = 0;
    const adapters = instanceIds.map((instanceId) => {
      const base = makeRestartAdapter(state, pooledCapabilities, instanceId);
      return {
        ...base,
        openSession: (input) =>
          base.openSession(input).pipe(
            Effect.map((session) => ({
              ...session,
              ...(nativeInjectSet.has(instanceId)
                ? {
                    injectHistory: () =>
                      Effect.sync(() => {
                        injectedHistoryCount += 1;
                        return true;
                      }),
                  }
                : {}),
              startTurn: (turnInput) =>
                Effect.gen(function* () {
                  messages.push(turnInput.message.text);
                  yield* session.startTurn(turnInput);
                }),
            })),
          ),
      } satisfies ProviderAdapter.ProviderAdapterV2["Service"];
    });
    const layerRegistry = Layer.succeed(ProviderAdapterRegistry.ProviderAdapterRegistryV2, {
      get: (instanceId) =>
        Effect.succeed(adapters.find((adapter) => adapter.instanceId === instanceId)!),
      list: () => Effect.succeed(instanceIds),
      getMetadata: (instanceId) =>
        Effect.succeed({
          driver,
          continuationKey: `codex:home:/${instanceId}`,
          enabled: true,
          capabilities: pooledCapabilities,
        }),
    });
    const defaultSelection: ModelSelection = { instanceId: providerInstanceId, model: "complete" };
    return yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const awaitCompletedRun = (runId?: RunId) =>
        orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) =>
              event.type === "run.updated" &&
              event.payload.status === "completed" &&
              (runId === undefined || event.payload.id === runId),
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.orDie,
          Effect.forkScoped,
        );
      const createDone = options.initialMessage === undefined ? null : yield* awaitCompletedRun();
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`${name}:create`),
        threadId,
        projectId: ProjectId.make(`project:${name}`),
        title: name,
        modelSelection: defaultSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
        ...(options.initialMessage === undefined
          ? {}
          : {
              initialMessage: {
                messageId: MessageId.make(`${name}:initial`),
                text: options.initialMessage.text,
                attachments: [],
                ...(options.initialMessage.team === undefined
                  ? {}
                  : { team: options.initialMessage.team }),
              },
            }),
        createdBy: "user",
        creationSource: "web",
      });
      if (createDone !== null) {
        yield* worker.drain();
        yield* Fiber.join(createDone);
        yield* worker.drain();
      }
      const send = (
        step: string,
        sendOptions: {
          readonly text?: string;
          readonly modelSelection?: ModelSelection;
          readonly team?: OrchestrationV2Team | null;
          readonly freshContext?: boolean;
          readonly senderThreadId?: ThreadId;
        } = {},
      ) =>
        Effect.gen(function* () {
          const terminal = yield* awaitCompletedRun();
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`${name}:${step}`),
            threadId,
            messageId: MessageId.make(`${name}:${step}`),
            text: sendOptions.text ?? step,
            attachments: [],
            modelSelection: sendOptions.modelSelection ?? defaultSelection,
            ...(sendOptions.team === undefined ? {} : { team: sendOptions.team }),
            ...(sendOptions.freshContext ? { freshContext: true } : {}),
            ...(sendOptions.senderThreadId === undefined
              ? {}
              : { senderThreadId: sendOptions.senderThreadId }),
            dispatchMode: { type: "start_immediately" },
            createdBy: sendOptions.senderThreadId === undefined ? "user" : "agent",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Fiber.join(terminal);
          yield* worker.drain();
          return yield* orchestrator.getThreadProjection(threadId);
        }).pipe(Effect.scoped, Effect.orDie);
      return yield* body({
        threadId,
        defaultSelection,
        orchestrator,
        worker,
        messages,
        getInjectedHistoryCount: () => injectedHistoryCount,
        send,
        awaitCompletedRun,
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(ProviderReplayHarness.layerWithRegistry({ name }, layerRegistry)),
    );
  });

it.live(
  "hands off and injects team prompts across Model <-> Team and Team <-> Team switches on the same provider",
  () =>
    withTeamHandoffHarness("team-transitions-same-provider", {}, ({ messages, send }) =>
      Effect.gen(function* () {
        const teamA: OrchestrationV2Team = {
          id: "team-a",
          name: "Team Alpha",
          prompt: "  Coordinate Alpha roles.  ",
        };
        const teamB: OrchestrationV2Team = {
          id: "team-b",
          name: "Team Beta",
          prompt: "Coordinate Beta roles.",
        };

        // 1. Model turn: no handoff, raw user message.
        const r1 = yield* send("turn-1");
        const modelThreadId = r1.thread.activeProviderThreadId!;
        assert.isEmpty(r1.contextHandoffs);
        assert.equal(messages[0], "turn-1");

        // 2. Model -> Team A (same provider): real handoff + trimmed Team A prompt.
        const r2 = yield* send("turn-2", { team: teamA });
        const teamAThreadId = r2.thread.activeProviderThreadId!;
        assert.notEqual(teamAThreadId, modelThreadId);
        assert.equal(r2.providerThreads.find((t) => t.id === teamAThreadId)?.teamId, teamA.id);
        assert.equal(r2.runs.at(-1)?.teamPrompt, teamA.prompt);
        assert.lengthOf(r2.contextHandoffs, 1);
        const h2 = r2.turnItems.find((item) => item.type === "handoff");
        expect(h2?.type).toBe("handoff");
        if (h2?.type !== "handoff") throw new Error("expected handoff item");
        assert.isUndefined(h2.fromTeams);
        assert.deepEqual(h2.toTeam, { id: teamA.id, name: teamA.name });
        assert.include(messages[1]!, "Coordinate Alpha roles.");
        assert.notInclude(messages[1]!, "  Coordinate Alpha roles.  ");
        assert.include(messages[1]!, "User message:\nturn-2");

        // 3. Team A -> Team A (same prompt): NO handoff, NO re-injection, NO duplicate teamPrompt persisted.
        const r3 = yield* send("turn-3", { team: teamA });
        assert.equal(r3.thread.activeProviderThreadId, teamAThreadId);
        assert.lengthOf(r3.contextHandoffs, 1);
        assert.isUndefined(r3.runs.at(-1)?.teamPrompt);
        assert.equal(messages[2], "turn-3");

        // 3b. Omitted `team` (`undefined`, e.g. agent message with senderThreadId) keeps Team A with NO handoff.
        const r3b = yield* send("turn-3b", {
          senderThreadId: ThreadId.make("thread:peer-agent"),
        });
        assert.equal(r3b.thread.activeProviderThreadId, teamAThreadId);
        assert.deepEqual(r3b.runs.at(-1)?.team, { id: teamA.id, name: teamA.name });
        assert.lengthOf(r3b.contextHandoffs, 1);
        assert.notInclude(messages[3]!, "Coordinate Alpha roles.");

        // 4. Team A -> Team B (same provider): real handoff + Team B prompt.
        const r4 = yield* send("turn-4", { team: teamB });
        const teamBThreadId = r4.thread.activeProviderThreadId!;
        assert.notEqual(teamBThreadId, teamAThreadId);
        assert.notEqual(teamBThreadId, modelThreadId);
        assert.lengthOf(r4.contextHandoffs, 2);
        const h4 = r4.turnItems.findLast((item) => item.type === "handoff");
        expect(h4?.type).toBe("handoff");
        if (h4?.type !== "handoff") throw new Error("expected handoff item");
        // Team B starts fresh and receives the full history across Run 1 (Model) and Runs 2-3b (Team A).
        assert.deepEqual(h4.fromTeams, [null, { id: teamA.id, name: teamA.name }]);
        assert.deepEqual(h4.toTeam, { id: teamB.id, name: teamB.name });
        assert.include(messages[4]!, "Coordinate Beta roles.");
        assert.include(messages[4]!, "User message:\nturn-4");

        // 5. Team B -> Team A (round-trip): delta handoff back to Team A AND re-injects Team A prompt.
        const r5 = yield* send("turn-5", { team: teamA });
        assert.equal(r5.thread.activeProviderThreadId, teamAThreadId);
        assert.lengthOf(r5.contextHandoffs, 3);
        assert.equal(r5.contextHandoffs.at(-1)?.strategy, "delta_since_target_last_seen");
        assert.include(messages[5]!, "Coordinate Alpha roles.");
        assert.include(messages[5]!, "User message:\nturn-5");

        // 6. Team A -> Model (explicit `team: null`): handoff back to Model thread, NO team prompt injected.
        const r6 = yield* send("turn-6", { team: null });
        assert.equal(r6.thread.activeProviderThreadId, modelThreadId);
        assert.isUndefined(r6.runs.at(-1)?.team);
        assert.lengthOf(r6.contextHandoffs, 4);
        const h6 = r6.turnItems.findLast((item) => item.type === "handoff");
        expect(h6?.type).toBe("handoff");
        if (h6?.type !== "handoff") throw new Error("expected handoff item");
        // Model's delta covers Runs 2-5 across Team A and Team B.
        assert.deepEqual(h6.fromTeams, [
          { id: teamA.id, name: teamA.name },
          { id: teamB.id, name: teamB.name },
        ]);
        assert.isUndefined(h6.toTeam);
        assert.notInclude(messages[6]!, "Coordinate Alpha roles.");
        assert.notInclude(messages[6]!, "Coordinate Beta roles.");
        assert.include(messages[6]!, "User message:\nturn-6");
      }),
    ),
);

it.live(
  "injects team prompt on first turn, after slash commands and /clear, slash-quotes prompts, handles cross-provider native injectHistory, and skips empty prompts",
  () => {
    const secondInstanceId = ProviderInstanceId.make("codex-other-group");
    return withTeamHandoffHarness(
      "team-prompt-lifecycle-and-native-inject",
      {
        extraInstanceIds: [secondInstanceId],
        nativeInjectInstanceIds: [secondInstanceId],
      },
      ({ messages, getInjectedHistoryCount, send }) =>
        Effect.gen(function* () {
          const selection2: ModelSelection = { instanceId: secondInstanceId, model: "complete" };
          const teamA: OrchestrationV2Team = {
            id: "team-a",
            name: "Team Alpha",
            prompt: "Alpha instructions.",
          };
          const teamSlash: OrchestrationV2Team = {
            id: "team-slash",
            name: "Slash Team",
            prompt: "/plan first\nCheck /status and /usr/bin",
          };
          const teamEmpty: OrchestrationV2Team = {
            id: "team-empty",
            name: "Silent Team",
            prompt: "   \n\t  ",
          };

          // 1. Slash command on first turn stays clean; team prompt defers to the first real turn.
          const r1 = yield* send("slash", { text: "/status", team: teamA });
          assert.isEmpty(r1.contextHandoffs);
          assert.equal(messages[0], "/status");

          // 2. First real turn gets the team prompt with no handoff (reading prompt from Turn 1).
          const r2 = yield* send("first-real", { text: "hello", team: teamA });
          assert.isEmpty(r2.contextHandoffs);
          assert.equal(messages[1], "Alpha instructions.\n\nUser message:\nhello");

          // 3. Second real turn on the same team does not re-inject.
          yield* send("second-real", { text: "follow-up", team: teamA });
          assert.equal(messages[2], "follow-up");

          // 4. `/clear` (`freshContext: true`) starts a fresh team session and injects the team prompt.
          const r4 = yield* send("fresh", {
            text: "after clear",
            team: teamA,
            freshContext: true,
          });
          assert.isEmpty(r4.contextHandoffs);
          assert.equal(messages[3], "Alpha instructions.\n\nUser message:\nafter clear");

          // 5. Same team on a different provider continuation group hands off (via native injectHistory) AND injects the team prompt.
          const r5 = yield* send("cross-provider", {
            text: "on provider 2",
            modelSelection: selection2,
            team: teamA,
          });
          assert.lengthOf(r5.contextHandoffs, 1);
          assert.equal(getInjectedHistoryCount(), 1);
          assert.equal(messages[4], "Alpha instructions.\n\nUser message:\non provider 2");

          // 6. Team prompt starting with `/` is slash-quoted while paths like `/usr/bin` stay intact.
          const r6 = yield* send("slash-prompt", {
            text: "run slash team",
            modelSelection: selection2,
            team: teamSlash,
          });
          assert.lengthOf(r6.contextHandoffs, 2);
          assert.equal(
            messages[5],
            "/\u2060plan first\nCheck /\u2060status and /usr/bin\n\nUser message:\nrun slash team",
          );

          // 7. Empty/whitespace team prompt still triggers a team-switch handoff without injecting an empty wrapper.
          const r7 = yield* send("empty-team", {
            text: "silent turn",
            modelSelection: selection2,
            team: teamEmpty,
          });
          assert.lengthOf(r7.contextHandoffs, 3);
          assert.equal(getInjectedHistoryCount(), 3);
          assert.equal(messages[6], "silent turn");
        }),
    );
  },
);

it.live(
  "launches in team mode, starts edited queued runs across team/model changes, and restarts active steer on team switch",
  () => {
    const teamA: OrchestrationV2Team = {
      id: "team-a",
      name: "Team Alpha",
      prompt: "Launch Alpha prompt.",
    };
    const teamB: OrchestrationV2Team = {
      id: "team-b",
      name: "Team Beta",
      prompt: "Edited Beta prompt.",
    };
    return withTeamHandoffHarness(
      "team-launch-queue-edit-steer",
      { initialMessage: { text: "initial turn", team: teamA } },
      ({ threadId, defaultSelection, orchestrator, worker, messages, send, awaitCompletedRun }) =>
        Effect.gen(function* () {
          const dispatchUser = (
            step: string,
            dispatchOptions: {
              readonly text: string;
              readonly modelSelection: ModelSelection;
              readonly team?: OrchestrationV2Team | null;
              readonly dispatchMode:
                | { readonly type: "start_immediately" }
                | { readonly type: "queue_after_active" }
                | { readonly type: "steer_active"; readonly targetRunId: RunId };
            },
          ) =>
            orchestrator
              .dispatch({
                type: "message.dispatch",
                commandId: CommandId.make(`team-q:${step}`),
                threadId,
                messageId: MessageId.make(`team-q:${step}`),
                text: dispatchOptions.text,
                attachments: [],
                modelSelection: dispatchOptions.modelSelection,
                ...(dispatchOptions.team === undefined ? {} : { team: dispatchOptions.team }),
                dispatchMode: dispatchOptions.dispatchMode,
                createdBy: "user",
                creationSource: "web",
              })
              .pipe(Effect.andThen(worker.drain()));

          const runEditedQueuedTurn = (step: {
            readonly id: string;
            readonly activeTeam: OrchestrationV2Team;
            readonly editText: string;
            readonly editTeam: OrchestrationV2Team | null;
          }) =>
            Effect.gen(function* () {
              yield* dispatchUser(`active-${step.id}`, {
                text: `long turn ${step.id}`,
                modelSelection: initialSelection,
                team: step.activeTeam,
                dispatchMode: { type: "start_immediately" },
              });
              const activeRun = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
              yield* dispatchUser(`queued-${step.id}`, {
                text: `queued ${step.id}`,
                modelSelection: defaultSelection,
                team: step.activeTeam,
                dispatchMode: { type: "queue_after_active" },
              });
              const queuedRun = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
                (run) => run.status === "queued",
              )!;
              yield* orchestrator.dispatch({
                type: "queued-run.edit",
                commandId: CommandId.make(`team-q:edit-${step.id}`),
                threadId,
                runId: queuedRun.id,
                text: step.editText,
                modelSelection: defaultSelection,
                team: step.editTeam,
              });
              yield* worker.drain();
              const queuedDone = yield* awaitCompletedRun(queuedRun.id);
              yield* orchestrator.dispatch({
                type: "run.interrupt",
                commandId: CommandId.make(`team-q:interrupt-${step.id}`),
                threadId,
                runId: activeRun.id,
                holdQueue: false,
              });
              yield* worker.drain();
              yield* Fiber.join(queuedDone);
              yield* worker.drain();
              return yield* orchestrator.getThreadProjection(threadId);
            });

          // 1. Thread created with initialMessage.team injected the team prompt on Turn 1.
          const afterLaunch = yield* orchestrator.getThreadProjection(threadId);
          const teamAThreadId = afterLaunch.thread.activeProviderThreadId!;
          assert.deepEqual(afterLaunch.runs[0]?.team, { id: teamA.id, name: teamA.name });
          assert.equal(messages[0], "Launch Alpha prompt.\n\nUser message:\ninitial turn");

          // 2. Turn 2 on same team reuses session without handoff or duplicate teamPrompt.
          const r2 = yield* send("same-team-2", { team: teamA });
          assert.equal(r2.thread.activeProviderThreadId, teamAThreadId);
          assert.isEmpty(r2.contextHandoffs);
          assert.isUndefined(r2.runs.at(-1)?.teamPrompt);
          assert.equal(messages[1], "same-team-2");

          // 3. Queued run edited from Team A -> Team B starts with handoff + Beta prompt.
          const afterQueueBeta = yield* runEditedQueuedTurn({
            id: "1",
            activeTeam: teamA,
            editText: "edited for beta",
            editTeam: teamB,
          });
          assert.deepEqual(afterQueueBeta.runs.at(-1)?.team, { id: teamB.id, name: teamB.name });
          assert.lengthOf(afterQueueBeta.contextHandoffs, 1);
          assert.include(messages.at(-1)!, "Edited Beta prompt.");
          assert.include(messages.at(-1)!, "User message:\nedited for beta");

          // 4. Queued run edited with `team: null` (clear to Model) starts with handoff and NO team prompt.
          const afterQueueModel = yield* runEditedQueuedTurn({
            id: "2",
            activeTeam: teamB,
            editText: "edited to model",
            editTeam: null,
          });
          assert.isUndefined(afterQueueModel.runs.at(-1)?.team);
          assert.lengthOf(afterQueueModel.contextHandoffs, 2);
          assert.notInclude(messages.at(-1)!, "Edited Beta prompt.");
          assert.notInclude(messages.at(-1)!, "Launch Alpha prompt.");
          assert.include(messages.at(-1)!, "User message:\nedited to model");

          // 5. Active steer across a team switch forces restart with handoff + target team prompt.
          yield* dispatchUser("active-steer", {
            text: "long steer source",
            modelSelection: initialSelection,
            team: teamA,
            dispatchMode: { type: "start_immediately" },
          });
          const activeSteerRun = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
          const steerRestartDone = yield* awaitCompletedRun(activeSteerRun.id);
          yield* dispatchUser("steer-switch", {
            text: "steer into beta",
            modelSelection: defaultSelection,
            team: teamB,
            dispatchMode: { type: "steer_active", targetRunId: activeSteerRun.id },
          });
          yield* Fiber.join(steerRestartDone);
          yield* worker.drain();

          const afterSteer = yield* orchestrator.getThreadProjection(threadId);
          const restarted = afterSteer.runs.find((run) => run.id === activeSteerRun.id)!;
          assert.deepEqual(restarted.team, { id: teamB.id, name: teamB.name });
          assert.include(messages.at(-1)!, "Edited Beta prompt.");
          assert.include(messages.at(-1)!, "User message:\nsteer into beta");
        }).pipe(Effect.scoped),
    );
  },
);
