import test from "node:test";
import assert from "node:assert/strict";
import { projectAgUiMessages } from "../dist/projector.js";

test("folds tool messages into assistant tool-call parts", () => {
  const messages = [
    { id: "u1", role: "user", content: "hello" },
    {
      id: "a1",
      role: "assistant",
      content: "using tools",
      toolCalls: [
        {
          id: "call-1",
          type: "function",
          function: { name: "weather", arguments: '{"city":"SF"}' },
        },
        {
          id: "call-2",
          type: "function",
          function: { name: "clock", arguments: '{"tz":"UTC"}' },
        },
      ],
    },
    {
      id: "tool-1",
      role: "tool",
      toolCallId: "call-1",
      content: '{"temp":20}',
    },
  ];

  const projected = projectAgUiMessages(messages, {
    isRunning: false,
    pendingToolCallIds: new Set(["call-2"]),
  });

  assert.equal(projected.length, 2);
  assert.equal(projected[1].status.type, "requires-action");
  assert.deepEqual(projected[1].content[1].args, { city: "SF" });
  assert.deepEqual(projected[1].content[1].result, { temp: 20 });
  assert.equal(projected[1].content[2].toolCallId, "call-2");
  assert.equal("result" in projected[1].content[2], false);
});

test("marks the last assistant message running while a run is active", () => {
  const projected = projectAgUiMessages(
    [
      { id: "u1", role: "user", content: "hello" },
      { id: "a1", role: "assistant", content: "streaming" },
    ],
    { isRunning: true, pendingToolCallIds: new Set() },
  );

  assert.equal(projected[1].status.type, "running");
});

test("surfaces the last run error on the last assistant message", () => {
  const projected = projectAgUiMessages(
    [{ id: "a1", role: "assistant", content: "partial" }],
    {
      isRunning: false,
      pendingToolCallIds: new Set(),
      error: new Error("boom"),
    },
  );

  assert.deepEqual(projected[0].status, {
    type: "incomplete",
    reason: "error",
    error: "boom",
  });
});
