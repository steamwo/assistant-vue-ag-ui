import {
  onMounted,
  onScopeDispose,
  toValue,
  watchEffect,
  type ComputedRef,
} from "vue";
import { useAui, useAuiState } from "@assistant-ui/vue";
import type { CreateAppendMessage } from "@assistant-ui/core";
import {
  createAgUiRuntimeController,
  type VueAgUiRuntimeController,
} from "./runtime.js";
import type {
  AgUiAssistantRuntime,
  AgUiRuntimeExtras,
  UseAgUiRuntimeInput,
} from "./types.js";
import type {
  AgUiInterrupt,
  AgUiResumeEntry,
} from "./upstream/runtime/types.js";

const EMPTY_INTERRUPTS: readonly AgUiInterrupt[] = Object.freeze([]);

type ExtrasEnvelope = {
  agui?: AgUiRuntimeExtras;
};

const readExtras = (value: unknown): AgUiRuntimeExtras | undefined =>
  value && typeof value === "object"
    ? (value as ExtrasEnvelope).agui
    : undefined;

const requireExtras = (
  aui: ReturnType<typeof useAui>,
): AgUiRuntimeExtras => {
  const extras = readExtras(aui.thread.getState().extras);
  if (!extras) {
    throw new Error(
      "AG-UI extras are unavailable. Mount a runtime created by assistant-ag-ui.",
    );
  }
  return extras;
};

export const useAgUiRuntimeController = (
  options: UseAgUiRuntimeInput,
): VueAgUiRuntimeController => {
  const controller = createAgUiRuntimeController(toValue(options));

  watchEffect(() => {
    controller.updateOptions(toValue(options));
  });

  onMounted(() => {
    void controller.start();
  });

  onScopeDispose(() => {
    controller.dispose();
  });

  return controller;
};

export const useAgUiRuntime = (
  options: UseAgUiRuntimeInput,
): AgUiAssistantRuntime =>
  useAgUiRuntimeController(options).runtime;

/**
 * Vue equivalent of React useAgUiInterrupts().
 * Returns a ComputedRef because Vue composables expose reactive values as refs.
 */
export const useAgUiInterrupts = (): ComputedRef<
  readonly AgUiInterrupt[]
> =>
  useAuiState(
    (state) =>
      readExtras(state.thread.extras)?.interrupts ?? EMPTY_INTERRUPTS,
  );

export const useAgUiSendA2uiAction = () => {
  const aui = useAui();
  return (action: Record<string, unknown>): void =>
    requireExtras(aui).sendA2uiAction(action);
};

export const useAgUiSubmitInterruptResponses = () => {
  const aui = useAui();
  return (responses: readonly AgUiResumeEntry[]): Promise<void> =>
    requireExtras(aui).submitInterruptResponses(responses);
};

export const useAgUiSteerAway = () => {
  const aui = useAui();
  return (
    message: CreateAppendMessage,
    responses?: readonly AgUiResumeEntry[],
  ): Promise<void> =>
    requireExtras(aui).steerAway(message, responses);
};

export const useAgUiState = <TState = unknown>(): ComputedRef<
  TState | undefined
> =>
  useAuiState(
    (state) =>
      readExtras(state.thread.extras)?.state as TState | undefined,
  );

export const useAgUiSetState = <TState = unknown>() => {
  const aui = useAui();
  return (
    next: TState | ((prev: TState | undefined) => TState),
  ): void => {
    requireExtras(aui).setState(
      next as Parameters<AgUiRuntimeExtras["setState"]>[0],
    );
  };
};
