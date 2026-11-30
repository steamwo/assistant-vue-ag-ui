import type { AbstractAgent, AgentSubscriber, RunAgentParameters } from "@ag-ui/client";
import type { Message, State, Tool } from "@ag-ui/core";

export type AgUiRunParametersFactory = (context: {
  agent: AbstractAgent;
  messages: readonly Message[];
  state: State;
}) => RunAgentParameters | Promise<RunAgentParameters>;

export type CreateAgUiRuntimeOptions = {
  /** Existing agent. If omitted, `url` is used to create an HttpAgent. */
  agent?: AbstractAgent;
  /** AG-UI HTTP/SSE endpoint. */
  url?: string;
  headers?: Record<string, string>;
  threadId?: string;
  initialMessages?: Message[];
  initialState?: State;

  /** Static tools advertised to the AG-UI server on each run. */
  tools?: Tool[];
  /** Additional run parameters, or a factory evaluated immediately before each run. */
  runParameters?: RunAgentParameters | AgUiRunParametersFactory;

  /**
   * Enables assistant-ui's external-store tool invocation tracker.
   * Use this when you register frontend tool executors in AuiConfig.
   * The same tool schemas should normally also be present in `tools` above.
   */
  enableClientTools?: boolean;

  /** Observe every AG-UI event without taking ownership of protocol reduction. */
  subscriber?: AgentSubscriber;

  onStateChange?: (state: State) => void;
  onError?: (error: Error) => void;
};

export type AgUiRuntimeController = {
  runtime: import("@assistant-ui/core").AssistantRuntime;
  agent: AbstractAgent;
  dispose(): void;
  cancel(): Promise<void>;
  getState(): State;
};
