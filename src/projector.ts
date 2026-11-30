import type {
  AssistantMessage,
  Message,
  ToolMessage,
  UserMessage,
} from "@ag-ui/core";
import type {
  MessageStatus,
  ThreadAssistantMessagePart,
  ThreadMessageLike,
  ThreadUserMessagePart,
  ToolCallMessagePart,
} from "@assistant-ui/core";

export type ProjectMessagesOptions = {
  isRunning: boolean;
  pendingToolCallIds: ReadonlySet<string>;
  error?: Error;
};

const parseJsonObject = (text: string): ToolCallMessagePart["args"] => {
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as ToolCallMessagePart["args"])
      : {};
  } catch {
    return {};
  }
};

const parseToolResult = (content: unknown): unknown => {
  if (typeof content !== "string") return content;
  try {
    return JSON.parse(content);
  } catch {
    return content;
  }
};

const metadataOf = (message: Message): ThreadMessageLike["metadata"] => ({
  custom: {
    agui: {
      ...(typeof (message as { metadata?: unknown }).metadata === "object" &&
      (message as { metadata?: unknown }).metadata !== null
        ? { metadata: (message as { metadata?: unknown }).metadata }
        : {}),
      ...("subagentRunId" in message && message.subagentRunId
        ? { subagentRunId: message.subagentRunId }
        : {}),
    },
  },
});

const textFromUserContent = (content: UserMessage["content"]): ThreadUserMessagePart[] => {
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }

  const parts: ThreadUserMessagePart[] = [];
  for (const part of content as readonly Record<string, unknown>[]) {
    if (part?.type === "text" && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text });
    }
  }

  // Keep a visible representation instead of silently dropping unsupported
  // multimodal input from a history snapshot.
  if (parts.length === 0 && content.length > 0) {
    parts.push({ type: "text", text: JSON.stringify(content) });
  }
  return parts;
};

const statusForAssistant = (
  message: AssistantMessage,
  index: number,
  lastRenderableIndex: number,
  options: ProjectMessagesOptions,
): MessageStatus => {
  const hasPendingTool =
    message.toolCalls?.some((call) => options.pendingToolCallIds.has(call.id)) ?? false;

  if (hasPendingTool) {
    return { type: "requires-action", reason: "tool-calls" };
  }

  if (index === lastRenderableIndex && options.isRunning) {
    return { type: "running" };
  }

  if (index === lastRenderableIndex && options.error) {
    return { type: "incomplete", reason: "error", error: options.error.message };
  }

  return { type: "complete", reason: "unknown" };
};

/**
 * Projects AG-UI's protocol-native message list into assistant-ui's UI model.
 * Tool-role messages are folded back into their owning assistant tool-call part.
 */
export function projectAgUiMessages(
  messages: readonly Message[],
  options: ProjectMessagesOptions,
): ThreadMessageLike[] {
  const toolResults = new Map<string, ToolMessage>();
  for (const message of messages) {
    if (message.role === "tool") {
      toolResults.set(message.toolCallId, message);
    }
  }

  const renderableIndices = messages
    .map((message, index) => (message.role === "tool" ? -1 : index))
    .filter((index) => index >= 0);
  const lastRenderableIndex = renderableIndices.at(-1) ?? -1;

  const result: ThreadMessageLike[] = [];

  messages.forEach((message, index) => {
    switch (message.role) {
      case "tool":
        return;

      case "user":
        result.push({
          id: message.id,
          role: "user",
          content: textFromUserContent(message.content),
          metadata: metadataOf(message),
        });
        return;

      case "system":
      case "developer":
        result.push({
          id: message.id,
          role: "system",
          content: [{ type: "text", text: message.content }],
          metadata: metadataOf(message),
        });
        return;

      case "reasoning":
        result.push({
          id: message.id,
          role: "assistant",
          content: [{ type: "reasoning", text: message.content }],
          status:
            index === lastRenderableIndex && options.isRunning
              ? { type: "running" }
              : { type: "complete", reason: "unknown" },
          metadata: metadataOf(message),
        });
        return;

      case "activity":
        result.push({
          id: message.id,
          role: "assistant",
          content: [
            {
              type: "data",
              name: `agui-activity/${message.activityType}`,
              data: message.content,
            },
          ],
          status:
            index === lastRenderableIndex && options.isRunning
              ? { type: "running" }
              : { type: "complete", reason: "unknown" },
          metadata: metadataOf(message),
        });
        return;

      case "assistant": {
        const assistant = message as AssistantMessage;
        const content: ThreadAssistantMessagePart[] = [];

        if (assistant.content) {
          content.push({ type: "text", text: assistant.content });
        }

        for (const toolCall of assistant.toolCalls ?? []) {
          const toolResult = toolResults.get(toolCall.id);
          const argsText = toolCall.function.arguments ?? "";
          const part: ToolCallMessagePart = {
            type: "tool-call",
            toolCallId: toolCall.id,
            toolName: toolCall.function.name,
            argsText,
            args: parseJsonObject(argsText),
            ...(toolResult
              ? {
                  result: parseToolResult(toolResult.content),
                  ...(toolResult.error ? { isError: true } : {}),
                }
              : {}),
          };
          content.push(part);
        }

        result.push({
          id: assistant.id,
          role: "assistant",
          content,
          status: statusForAssistant(assistant, index, lastRenderableIndex, options),
          metadata: metadataOf(message),
        });
        return;
      }
    }
  });

  return result;
}
