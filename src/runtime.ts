import {
  HttpAgent,
  type AbstractAgent,
  type AgentSubscriber,
  type RunAgentParameters,
} from "@ag-ui/client";
import type { Message, State, ToolMessage, UserMessage } from "@ag-ui/core";
import type {
  AddToolResultOptions,
  AppendMessage,
  AssistantRuntime,
  ExternalStoreAdapter,
  ThreadMessageLike,
} from "@assistant-ui/core";
import {
  AssistantRuntimeImpl,
  ExternalStoreRuntimeCore,
} from "@assistant-ui/core/internal";
import { RuntimeAdapter } from "@assistant-ui/core/store";
import { projectAgUiMessages } from "./projector.js";
import type {
  AgUiRunParametersFactory,
  AgUiRuntimeController,
  CreateAgUiRuntimeOptions,
} from "./types.js";

const randomId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `agui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

const textOfAppendMessage = (message: AppendMessage): string => {
  if ((message.attachments?.length ?? 0) > 0) {
    throw new Error(
      "This adapter's first version is text-only for outbound user messages; attachments are not implemented yet.",
    );
  }

  let text = "";
  for (const part of message.content) {
    if (part.type === "text") {
      text += part.text;
      continue;
    }
    throw new Error(
      `This adapter's first version cannot send outbound '${part.type}' message parts yet.`,
    );
  }
  return text;
};

const toAgUiMessage = (message: AppendMessage): Message => {
  const id = message.sourceId ?? randomId();
  const content = textOfAppendMessage(message);

  if (message.role === "system") {
    return { id, role: "system", content };
  }
  if (message.role === "assistant") {
    return { id, role: "assistant", content };
  }

  const userMessage: UserMessage = { id, role: "user", content };
  return userMessage;
};

const stringifyResult = (value: unknown): string => {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const trimAfter = (messages: readonly Message[], parentId: string | null): Message[] => {
  if (parentId === null) return [];
  const index = messages.findIndex((message) => message.id === parentId);
  if (index < 0) return [...messages];
  return messages.slice(0, index + 1);
};

const mergeRunParameters = async (
  options: CreateAgUiRuntimeOptions,
  agent: AbstractAgent,
  messages: readonly Message[],
  state: State,
): Promise<RunAgentParameters> => {
  const configured = options.runParameters;
  const base =
    typeof configured === "function"
      ? await (configured as AgUiRunParametersFactory)({ agent, messages, state })
      : configured ?? {};

  return {
    ...base,
    ...(options.tools ? { tools: options.tools } : {}),
  };
};

export function createAgUiRuntimeController(
  options: CreateAgUiRuntimeOptions,
): AgUiRuntimeController {
  if (!options.agent && !options.url) {
    throw new Error("createAgUiRuntime requires either `agent` or `url`.");
  }

  const agent: AbstractAgent =
    options.agent ??
    new HttpAgent({
      url: options.url!,
      headers: options.headers,
      threadId: options.threadId,
      initialMessages: options.initialMessages,
      initialState: options.initialState,
    });

  let messages: readonly Message[] = [...(agent.messages ?? [])];
  let state: State = agent.state;
  let isRunning = false;
  let activeRunId: string | undefined;
  let lastError: Error | undefined;
  let pendingToolCallIds = new Set<string>();
  let disposed = false;
  let core: ExternalStoreRuntimeCore | undefined;

  const publish = () => {
    if (!disposed && core) core.setAdapter(makeAdapter());
  };

  const refreshFromAgent = () => {
    messages = [...(agent.messages ?? [])];
    state = agent.state;
  };

  const reportError = (error: unknown) => {
    const normalized = asError(error);
    lastError = normalized;
    options.onError?.(normalized);
  };

  const stopActiveRun = async (): Promise<void> => {
    agent.abortRun();
    // abortRun() stops transport; detachActiveRun() waits until the current
    // AG-UI pipeline has finalized so a replacement run cannot race old tail
    // events against the same agent messages/state.
    await agent.detachActiveRun();
  };

  const startRun = async (): Promise<void> => {
    if (disposed) return;

    // One in-flight HTTP run per adapter instance. A fresh user turn supersedes
    // the previous run instead of allowing two streams to mutate one agent.
    if (isRunning) await stopActiveRun();

    const runId = randomId();
    activeRunId = runId;
    pendingToolCallIds = new Set();
    lastError = undefined;
    isRunning = true;
    publish();

    try {
      const parameters = await mergeRunParameters(options, agent, messages, state);
      await agent.runAgent({ ...parameters, runId });
    } catch (error) {
      // Abort is a normal control path. The client may throw DOMException or a
      // transport-specific error, so only surface it if this run still owns the UI.
      if (activeRunId === runId && !disposed) {
        const normalized = asError(error);
        if (normalized.name !== "AbortError") reportError(normalized);
      }
    } finally {
      if (activeRunId === runId && !disposed) {
        refreshFromAgent();
        isRunning = false;
        publish();
      }
    }
  };

  const onAddToolResult = async (result: AddToolResultOptions) => {
    const content = stringifyResult(result.result);
    const toolMessage: ToolMessage = {
      id: randomId(),
      role: "tool",
      toolCallId: result.toolCallId,
      content,
      ...(result.isError ? { error: content } : {}),
    };

    agent.addMessage(toolMessage);
    pendingToolCallIds.delete(result.toolCallId);
    refreshFromAgent();
    publish();

    // AG-UI requires all frontend tool calls left pending by the previous run
    // to be answered before the continuation run starts. assistant-ui may
    // deliver those results one at a time, so wait for the full batch.
    if (pendingToolCallIds.size === 0) {
      await startRun();
    }
  };

  const onNew = async (message: AppendMessage) => {
    agent.addMessage(toAgUiMessage(message));
    refreshFromAgent();
    publish();
    if (message.startRun === false) return;
    await startRun();
  };

  const onEdit = async (message: AppendMessage) => {
    await stopActiveRun();
    agent.messages = trimAfter(agent.messages ?? [], message.parentId);
    agent.addMessage(toAgUiMessage(message));
    refreshFromAgent();
    publish();
    if (message.startRun === false) return;
    await startRun();
  };

  const onReload = async (parentId: string | null) => {
    await stopActiveRun();
    agent.messages = trimAfter(agent.messages ?? [], parentId);
    refreshFromAgent();
    publish();
    await startRun();
  };

  const onCancel = async () => {
    await stopActiveRun();
    isRunning = false;
    refreshFromAgent();
    publish();
  };

  const makeAdapter = (): ExternalStoreAdapter<ThreadMessageLike> => ({
    messages: projectAgUiMessages(messages, {
      isRunning,
      pendingToolCallIds,
      error: lastError,
    }),
    convertMessage: (message) => message,
    isRunning,
    activeRunId,
    state,
    onNew,
    onEdit,
    onReload,
    onCancel,
    onAddToolResult,
    unstable_enableToolInvocations: options.enableClientTools ?? false,
  });

  const subscriber: AgentSubscriber = {
    onRunInitialized: ({ input }) => {
      if (activeRunId === input.runId) {
        isRunning = true;
        publish();
      }
    },
    onRunStartedEvent: ({ input, event }) => {
      if (activeRunId === input.runId) {
        activeRunId = event.runId;
        isRunning = true;
        publish();
      }
    },
    onRunFinishedEvent: (params) => {
      if (activeRunId !== params.input.runId && activeRunId !== params.event.runId) return;

      if (params.outcome === "success") {
        pendingToolCallIds = new Set(params.pendingToolCallIds ?? []);
      } else {
        pendingToolCallIds = new Set();
      }
      isRunning = false;
      publish();
    },
    onRunErrorEvent: ({ input, event }) => {
      if (activeRunId !== input.runId && activeRunId !== event.runId) return;
      isRunning = false;
      reportError(new Error(event.message));
      publish();
    },
    onRunFailed: ({ input, error }) => {
      if (activeRunId !== input.runId) return;
      isRunning = false;
      reportError(error);
      publish();
    },
    onMessagesChanged: ({ messages: nextMessages }) => {
      messages = [...nextMessages] as Message[];
      publish();
    },
    onStateChanged: ({ state: nextState }) => {
      state = nextState;
      options.onStateChange?.(nextState);
      publish();
    },
  };

  const subscription = agent.subscribe(subscriber);
  const userSubscription = options.subscriber
    ? agent.subscribe(options.subscriber)
    : undefined;

  core = new ExternalStoreRuntimeCore(makeAdapter());
  const runtime = new AssistantRuntimeImpl(core) as AssistantRuntime;

  return {
    runtime,
    agent,
    async cancel() {
      await onCancel();
    },
    getState() {
      return state;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      agent.abortRun();
      subscription.unsubscribe();
      userSubscription?.unsubscribe();
    },
  };
}

export function createAgUiRuntime(options: CreateAgUiRuntimeOptions): AssistantRuntime {
  return createAgUiRuntimeController(options).runtime;
}

/** Convenience entry for `AuiConfig({ threads: AGUIChat(...) })`. */
export function AGUIChat(options: CreateAgUiRuntimeOptions) {
  return RuntimeAdapter(createAgUiRuntime(options));
}
