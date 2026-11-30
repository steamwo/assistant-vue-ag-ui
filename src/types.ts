import type {
  AbstractAgent,
  RunAgentParameters,
} from "@ag-ui/client";
import type { Message, State, Tool } from "@ag-ui/core";
import type { AssistantRuntime } from "@assistant-ui/core";
import type { MaybeRefOrGetter } from "vue";
import type { AgUiThreadController } from "./upstream/runtime/AgUiThreadController.js";
import type {
  AgUiInterrupt,
  AgUiResumeEntry,
  UseAgUiRuntimeOptions,
} from "./upstream/runtime/types.js";

export type {
  AgUiCustomMetadata,
  AgUiEvent,
  AgUiInterrupt,
  AgUiInterruptReason,
  AgUiOpaqueReasoning,
  AgUiResumeEntry,
  AgUiResumeTranscript,
  AgUiRunFinishedOutcome,
  AgUiRuntimeExtras,
  AgUiSubagentFinishedOutcome,
  UseAgUiRuntimeAdapters,
  UseAgUiRuntimeOptions,
  UseAgUiThreadListAdapter,
} from "./upstream/runtime/types.js";

export type AgUiRunParametersFactory = (context: {
  agent: AbstractAgent;
  messages: readonly Message[];
  state: State;
}) => RunAgentParameters | Promise<RunAgentParameters>;

export type CreateAgUiRuntimeOptions = Omit<UseAgUiRuntimeOptions, "agent"> & {
  /** Existing AG-UI agent. If omitted, an HttpAgent is created from `url`. */
  agent?: AbstractAgent;
  /** Convenience HttpAgent configuration. */
  url?: string;
  headers?: Record<string, string>;
  threadId?: string;
  initialMessages?: Message[];
  initialState?: State;

  /**
   * Backward-compatible static AG-UI tool schemas. These are merged with
   * assistant-ui model-context tools immediately before the run is sent.
   */
  tools?: Tool[];

  /**
   * Backward-compatible run parameters. Only extension fields are merged:
   * tools, context and forwardedProps. The React-parity controller continues
   * to own threadId, runId, messages, state and resume.
   */
  runParameters?: RunAgentParameters | AgUiRunParametersFactory;

  /**
   * React parity enables assistant-ui's frontend tool invocation tracker.
   * Set false only to preserve a legacy host that executes every tool itself.
   */
  enableClientTools?: boolean;
};

export type AgUiAssistantRuntime = AssistantRuntime & {
  /** @deprecated Prefer useAgUiInterrupts(). */
  unstable_getPendingInterrupts: () => readonly AgUiInterrupt[];
  /** @deprecated Prefer useAgUiSubmitInterruptResponses(). */
  unstable_submitInterruptResponses: (
    responses: readonly AgUiResumeEntry[],
  ) => Promise<void>;
};

export type AgUiRuntimeController = {
  readonly runtime: AgUiAssistantRuntime;
  readonly agent: AbstractAgent;
  readonly core: AgUiThreadController;
  updateOptions(options: CreateAgUiRuntimeOptions): void;
  start(): Promise<void>;
  cancel(): Promise<void>;
  getState(): State | undefined;
  dispose(): void;
};

export type UseAgUiRuntimeInput =
  MaybeRefOrGetter<CreateAgUiRuntimeOptions>;
