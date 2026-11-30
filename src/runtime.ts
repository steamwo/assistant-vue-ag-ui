import {
  HttpAgent,
  type AbstractAgent,
  type RunAgentInput,
  type RunAgentParameters,
} from "@ag-ui/client";
import type { State, Tool } from "@ag-ui/core";
import {
  createMessageQueue,
  type AppendMessage,
  type ExternalStoreAdapter,
  type ExternalStoreThreadListAdapter,
  type MessageQueueController,
  type ThreadMessage,
  type ToolExecutionStatus,
} from "@assistant-ui/core";
import {
  AssistantRuntimeImpl,
  ExternalStoreRuntimeCore,
} from "@assistant-ui/core/internal";
import { RuntimeAdapter } from "@assistant-ui/core/store";
import { AgUiThreadController } from "./upstream/runtime/AgUiThreadController.js";
import { makeLogger } from "./upstream/runtime/logger.js";
import type {
  AgUiRuntimeExtras,
  UseAgUiThreadListAdapter,
} from "./upstream/runtime/types.js";
import type {
  AgUiAssistantRuntime,
  AgUiRunParametersFactory,
  AgUiRuntimeController,
  CreateAgUiRuntimeOptions,
} from "./types.js";

const runtimeControllers = new WeakMap<
  AgUiAssistantRuntime,
  VueAgUiRuntimeController
>();

const sameToolStatuses = (
  left: Record<string, ToolExecutionStatus>,
  right: Record<string, ToolExecutionStatus>,
): boolean => {
  const a = Object.keys(left);
  const b = Object.keys(right);
  if (a.length !== b.length) return false;
  return a.every(
    (key) =>
      Object.hasOwn(right, key) &&
      JSON.stringify(left[key]) === JSON.stringify(right[key]),
  );
};

const mergeTools = (
  primary: readonly Tool[] | undefined,
  secondary: readonly Tool[] | undefined,
): Tool[] | undefined => {
  const map = new Map<string, Tool>();
  for (const tool of primary ?? []) map.set(tool.name, tool);
  for (const tool of secondary ?? []) map.set(tool.name, tool);
  return map.size > 0 ? [...map.values()] : undefined;
};

export class VueAgUiRuntimeController implements AgUiRuntimeController {
  private options: CreateAgUiRuntimeOptions;
  private _agent: AbstractAgent;
  private ownedHttpAgent: HttpAgent | null = null;
  private readonly loggerRef = { current: makeLogger() };

  public readonly core: AgUiThreadController;
  private readonly externalCore: ExternalStoreRuntimeCore;
  public readonly runtime: AgUiAssistantRuntime;

  private unsubscribeCore: (() => void) | undefined;
  private queueController: MessageQueueController | null = null;
  private unsubscribeQueue: (() => void) | undefined;
  private toolStatuses: Record<string, ToolExecutionStatus> = {};
  private busyEdges = 0;
  private lastQueueBusy: boolean | undefined;
  private switchingGeneration: number | null = null;
  private threadSwitchGeneration = 0;
  private disposed = false;
  private syncingAdapter = false;
  private resyncRequested = false;

  constructor(options: CreateAgUiRuntimeOptions) {
    this.options = options;
    this._agent = this.resolveAgent(options);
    this.loggerRef.current = makeLogger(options.logger);
    this.configureQueue();

    this.core = new AgUiThreadController(this.makeCoreOptions());
    this.externalCore = new ExternalStoreRuntimeCore(this.makeAdapter());
    const baseRuntime = new AssistantRuntimeImpl(
      this.externalCore,
    ) as unknown as AgUiAssistantRuntime;

    baseRuntime.unstable_getPendingInterrupts = () =>
      this.core.getPendingInterrupts()?.interrupts ?? [];
    baseRuntime.unstable_submitInterruptResponses = (responses) =>
      this.core.submitInterruptResponses(responses);

    this.runtime = baseRuntime;
    runtimeControllers.set(this.runtime, this);

    this.core.attachRuntime(this.runtime);
    this.unsubscribeCore = this.core.subscribe(() => {
      this.syncQueueState();
      this.syncAdapter();
    });

    this.syncQueueState();
    this.syncAdapter();
  }

  get agent(): AbstractAgent {
    return this._agent;
  }

  private resolveAgent(options: CreateAgUiRuntimeOptions): AbstractAgent {
    if (options.agent) {
      this.ownedHttpAgent = null;
      return options.agent;
    }
    if (!options.url) {
      throw new Error(
        "assistant-ag-ui requires either an existing `agent` or an AG-UI `url`.",
      );
    }

    if (this.ownedHttpAgent) {
      this.ownedHttpAgent.url = options.url;
      this.ownedHttpAgent.headers = { ...(options.headers ?? {}) };
      if (options.threadId !== undefined) {
        this.ownedHttpAgent.threadId = options.threadId;
      }
      return this.ownedHttpAgent;
    }

    this.ownedHttpAgent = new HttpAgent({
      url: options.url,
      headers: options.headers,
      threadId: options.threadId,
      initialMessages: options.initialMessages,
      initialState: options.initialState,
    });
    return this.ownedHttpAgent;
  }

  private makeCoreOptions() {
    const hasLegacyRunExtensions =
      this.options.tools !== undefined ||
      this.options.runParameters !== undefined;

    return {
      agent: this._agent,
      logger: this.loggerRef.current,
      showThinking: this.options.showThinking ?? true,
      joinStrategy: this.options.joinStrategy,
      joinAdjacentAssistantMessages:
        this.options.joinAdjacentAssistantMessages ?? false,
      getRunContext: this.options.getRunContext,
      resumeTranscript: this.options.resumeTranscript,
      autoCancelPendingToolCalls:
        this.options.autoCancelPendingToolCalls,
      ...(hasLegacyRunExtensions
        ? {
            prepareRunInput: (input: RunAgentInput) =>
              this.prepareRunInput(input),
          }
        : {}),
      ...(this.options.onError ? { onError: this.options.onError } : {}),
      ...(this.options.onCancel ? { onCancel: this.options.onCancel } : {}),
      ...(this.options.adapters?.history
        ? { history: this.options.adapters.history }
        : {}),
      isThreadSwitching: () => this.switchingGeneration !== null,
    };
  }

  private async resolveLegacyRunParameters(
    input: RunAgentInput,
  ): Promise<RunAgentParameters | undefined> {
    const configured = this.options.runParameters;
    if (!configured) return undefined;
    return typeof configured === "function"
      ? await (configured as AgUiRunParametersFactory)({
          agent: this._agent,
          messages: input.messages,
          state: input.state,
        })
      : configured;
  }

  private async prepareRunInput(
    input: RunAgentInput,
  ): Promise<RunAgentInput> {
    const configured = await this.resolveLegacyRunParameters(input);
    const tools = mergeTools(
      input.tools,
      mergeTools(configured?.tools, this.options.tools),
    );
    const context = [
      ...(input.context ?? []),
      ...(configured?.context ?? []),
    ];
    const forwardedProps = {
      ...(configured?.forwardedProps ?? {}),
      ...(input.forwardedProps ?? {}),
    };

    return {
      ...input,
      ...(tools !== undefined ? { tools } : {}),
      ...(context.length > 0 ? { context } : {}),
      ...(Object.keys(forwardedProps).length > 0
        ? { forwardedProps }
        : {}),
      // Controller-owned protocol invariants win over legacy extensions.
      threadId: input.threadId,
      runId: input.runId,
      messages: input.messages,
      state: input.state,
      ...(input.resume !== undefined ? { resume: input.resume } : {}),
    };
  }

  private configureQueue(): void {
    const enabled = this.options.unstable_enableMessageQueue === true;
    if (enabled && !this.queueController) {
      let controller: MessageQueueController | null = null;
      controller = createMessageQueue({
        run: (message) => {
          const active = controller;
          if (this.switchingGeneration !== null) {
            active?.notifyIdle();
            return;
          }
          const edgesAtDispatch = this.busyEdges;
          const releaseIfNoRun = () => {
            if (
              this.queueController !== active ||
              this.busyEdges !== edgesAtDispatch ||
              this.core.getPendingInterrupts() !== null
            )
              return;
            active?.notifyIdle();
          };
          void this.core.append(message).then(releaseIfNoRun, (error) => {
            releaseIfNoRun();
            this.loggerRef.current.error(
              "[agui] queued message failed to send",
              error,
            );
          });
        },
      });
      this.queueController = controller;
      this.unsubscribeQueue = controller.subscribe(() => this.syncAdapter());
      this.lastQueueBusy = undefined;
    } else if (!enabled && this.queueController) {
      this.unsubscribeQueue?.();
      this.unsubscribeQueue = undefined;
      this.queueController.clear();
      this.queueController = null;
      this.lastQueueBusy = undefined;
    }

    if (this.queueController) {
      if (this.options.isSendDisabled === true) {
        this.queueController.hold();
      } else {
        this.queueController.release();
      }
    }
  }

  private syncQueueState(): void {
    const queue = this.queueController;
    if (!queue) return;

    if (this.options.isSendDisabled === true) queue.hold();
    else queue.release();

    const hasExecutingTools = Object.values(this.toolStatuses).some(
      (status) => status?.type === "executing",
    );
    const snapshot = this.core.getSnapshot();
    const busy =
      snapshot.isRunning ||
      hasExecutingTools ||
      this.core.getPendingInterrupts() !== null;

    if (this.lastQueueBusy === busy) return;
    this.lastQueueBusy = busy;
    if (busy) {
      this.busyEdges++;
      queue.notifyBusy();
    } else {
      queue.notifyIdle();
    }
  }

  private makeThreadListAdapter():
    | ExternalStoreThreadListAdapter
    | undefined {
    const adapter = this.options.adapters?.threadList;
    if (!adapter) return undefined;

    const { onSwitchToNewThread, onSwitchToThread, ...rest } = adapter;

    const abandonPreviousThread = () => {
      this.queueController?.notifyCancelled();
      if (this.core.isRunning()) {
        try {
          this.core.leave();
        } catch (error) {
          this.loggerRef.current.error(
            "[agui] cancelling the run on thread switch failed",
            error,
          );
        }
      }
      this.queueController?.clear();
    };

    const releaseSwitch = (generation: number) => {
      if (this.switchingGeneration === generation) {
        this.switchingGeneration = null;
      }
    };

    return {
      ...rest,
      onSwitchToNewThread: onSwitchToNewThread
        ? async () => {
            const generation = ++this.threadSwitchGeneration;
            this.switchingGeneration = generation;
            try {
              abandonPreviousThread();
              if (generation !== this.threadSwitchGeneration) return;
              this.core.applyExternalMessages([]);
              this.core.resetThreadState();
              await onSwitchToNewThread();
              if (generation !== this.threadSwitchGeneration) return;
              abandonPreviousThread();
              if (generation !== this.threadSwitchGeneration) return;
              this.core.applyExternalMessages([]);
              this.core.resetThreadState();
            } finally {
              releaseSwitch(generation);
              this.syncAdapter();
            }
          }
        : undefined,
      onSwitchToThread: onSwitchToThread
        ? async (threadId: string) => {
            const generation = ++this.threadSwitchGeneration;
            this.switchingGeneration = generation;
            try {
              abandonPreviousThread();
              if (generation !== this.threadSwitchGeneration) return;
              this.core.applyExternalMessages([]);
              this.core.resetThreadState();
              const result = await onSwitchToThread(threadId);
              if (generation !== this.threadSwitchGeneration) return;
              abandonPreviousThread();
              if (generation !== this.threadSwitchGeneration) return;
              this.core.applyExternalMessages([]);
              this.core.resetThreadState();
              this.core.applyExternalMessages(result.messages);
              if (result.state !== undefined) {
                this.core.loadExternalState(result.state);
              }
              if (generation !== this.threadSwitchGeneration) return;
              releaseSwitch(generation);
              if (result.unstable_resume) {
                void this.core.resumeInFlightRun(result.messages);
              }
            } finally {
              releaseSwitch(generation);
              this.syncAdapter();
            }
          }
        : undefined,
    };
  }

  private makeExtras(): { agui: AgUiRuntimeExtras } {
    return {
      agui: {
        interrupts:
          this.core.getPendingInterrupts()?.interrupts ?? [],
        sendA2uiAction: (action) => this.core.sendA2uiAction(action),
        submitInterruptResponses: (responses) =>
          this.core.submitInterruptResponses(responses),
        steerAway: (message, responses) =>
          this.core.steerAway(message, responses),
        state: this.core.getState(),
        setState: (next) => this.core.setState(next),
      },
    };
  }

  private setToolStatuses = (
    statuses: Record<string, ToolExecutionStatus>,
  ) => {
    if (sameToolStatuses(this.toolStatuses, statuses)) return;
    this.toolStatuses = statuses;
    this.syncQueueState();
    this.syncAdapter();
  };

  private makeAdapter(): ExternalStoreAdapter<ThreadMessage> {
    const snapshot = this.core.getSnapshot();
    const adapters = this.options.adapters;
    const threadList = this.makeThreadListAdapter();

    return {
      isDisabled: this.options.isDisabled,
      isSendDisabled: this.options.isSendDisabled,
      suggestions: this.options.suggestions,
      unstable_capabilities: this.options.unstable_capabilities,
      isLoading: snapshot.isLoading,
      messageRepository: snapshot.messageRepository,
      state: snapshot.state,
      isRunning: snapshot.isRunning,
      extras: this.makeExtras(),
      unstable_enableToolInvocations:
        this.options.enableClientTools ?? true,
      unstable_isClientToolCall: (toolCall) =>
        this.core.isToolCallNamedByInterrupt(toolCall.toolCallId)
          ? false
          : undefined,
      unstable_persistsHistory: true,
      setToolStatuses: this.setToolStatuses,
      onNew: (message: AppendMessage) =>
        this.switchingGeneration !== null
          ? Promise.resolve()
          : this.core.append(message),
      onVoiceTranscript: (message) =>
        this.core.appendVoiceTranscript(message),
      onEdit: (message: AppendMessage) => {
        this.queueController?.clear();
        return this.core.edit(message);
      },
      onReload: (parentId, config) => {
        this.queueController?.clear();
        return this.core.reload(parentId, config);
      },
      onDelete: (messageId) => this.core.deleteMessage(messageId),
      onCancel: async () => {
        this.queueController?.notifyCancelled();
        await this.core.cancel();
      },
      onAddToolResult: (options) => this.core.addToolResult(options),
      unstable_onRecordToolInteraction: (options) =>
        this.core.recordToolInteraction(options),
      onRespondToToolApproval: (options) =>
        this.core.respondToToolApproval(options).catch((error: unknown) => {
          this.core.reportError(error);
          throw error;
        }),
      onResume: (config) => this.core.resume(config),
      setMessages: (messages) =>
        this.core.applyExternalMessages(messages),
      onImport: (messages) =>
        this.core.applyExternalMessages(messages),
      onLoadExternalState: (state) =>
        this.core.loadExternalState(state),
      adapters: {
        attachments: adapters?.attachments,
        speech: adapters?.speech,
        dictation: adapters?.dictation,
        voice: adapters?.voice,
        feedback: adapters?.feedback,
        threadList,
      },
      ...(this.queueController
        ? { queue: this.queueController.adapter }
        : {}),
    };
  }

  private syncAdapter(): void {
    if (this.disposed) return;
    if (this.syncingAdapter) {
      this.resyncRequested = true;
      return;
    }

    this.syncingAdapter = true;
    try {
      do {
        this.resyncRequested = false;
        this.externalCore.setAdapter(this.makeAdapter());
      } while (this.resyncRequested);
    } finally {
      this.syncingAdapter = false;
    }
  }

  updateOptions(options: CreateAgUiRuntimeOptions): void {
    if (this.disposed) return;
    this.options = options;
    this._agent = this.resolveAgent(options);
    this.loggerRef.current = makeLogger(options.logger);
    this.core.updateOptions(this.makeCoreOptions());
    this.configureQueue();
    this.syncQueueState();
    this.syncAdapter();
  }

  async start(): Promise<void> {
    if (this.disposed) return;
    await this.core.__internal_load();
  }

  async cancel(): Promise<void> {
    if (this.disposed) return;
    this.queueController?.notifyCancelled();
    await this.core.cancel();
  }

  getState(): State | undefined {
    return this.core.getState() as State | undefined;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeCore?.();
    this.unsubscribeCore = undefined;
    this.unsubscribeQueue?.();
    this.unsubscribeQueue = undefined;
    this.queueController?.clear();
    this.queueController = null;
    this.core.detachRuntime();
    runtimeControllers.delete(this.runtime);
  }
}

export const createAgUiRuntimeController = (
  options: CreateAgUiRuntimeOptions,
): VueAgUiRuntimeController => new VueAgUiRuntimeController(options);

export const createAgUiRuntime = (
  options: CreateAgUiRuntimeOptions,
): AgUiAssistantRuntime => {
  const controller = createAgUiRuntimeController(options);
  void controller.start();
  return controller.runtime;
};

export const getAgUiRuntimeController = (
  runtime: AgUiAssistantRuntime,
): AgUiRuntimeController | undefined => runtimeControllers.get(runtime);

export const disposeAgUiRuntime = (
  runtime: AgUiAssistantRuntime,
): void => {
  runtimeControllers.get(runtime)?.dispose();
};

export const AGUIChat = (options: CreateAgUiRuntimeOptions) =>
  RuntimeAdapter(createAgUiRuntime(options));
