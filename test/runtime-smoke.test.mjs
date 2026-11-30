import test from "node:test";
import assert from "node:assert/strict";

import {
  createAgUiRuntimeController,
  toAgUiMessages,
} from "../dist/index.js";

test("controller exposes shared state and AG-UI extras without starting a request", () => {
  const controller = createAgUiRuntimeController({
    url: "http://127.0.0.1:9/ag-ui",
    threadId: "thread-smoke",
    initialState: { count: 1 },
  });

  assert.deepEqual(controller.getState(), { count: 1 });

  const before = controller.runtime.thread.getState();
  assert.deepEqual(before.state, { count: 1 });
  assert.equal(typeof before.extras.agui.sendA2uiAction, "function");
  assert.equal(typeof before.extras.agui.submitInterruptResponses, "function");
  assert.deepEqual(before.extras.agui.interrupts, []);

  controller.core.setState({ count: 2 });

  const after = controller.runtime.thread.getState();
  assert.deepEqual(after.state, { count: 2 });
  assert.deepEqual(after.extras.agui.state, { count: 2 });

  controller.dispose();
});

test("upstream conversion preserves reasoning, tool call and tool result records", () => {
  const messages = [
    {
      id: "user-1",
      role: "user",
      content: [{ type: "text", text: "look it up" }],
    },
    {
      id: "assistant-1",
      role: "assistant",
      content: [
        { type: "reasoning", text: "I should use the tool." },
        { type: "text", text: "Checking." },
        {
          type: "tool-call",
          toolCallId: "call-1",
          toolName: "lookup",
          args: { query: "x" },
          argsText: "{\"query\":\"x\"}",
          result: { ok: true },
        },
      ],
    },
  ];

  const wire = toAgUiMessages(messages);
  assert.deepEqual(
    wire.map((message) => message.role),
    ["user", "reasoning", "assistant", "tool"],
  );

  const assistant = wire.find((message) => message.role === "assistant");
  assert.equal(assistant.toolCalls[0].id, "call-1");
  assert.equal(assistant.toolCalls[0].function.name, "lookup");

  const tool = wire.find((message) => message.role === "tool");
  assert.equal(tool.toolCallId, "call-1");
  assert.equal(tool.content, JSON.stringify({ ok: true }));
});
