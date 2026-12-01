# assistant-vue-ag-ui

Vue AG-UI runtime adapter for `assistant-ui`, built to track the runtime behavior of
`@assistant-ui/react-ag-ui` without using React for rendering.

The transport and protocol reducer remain `@ag-ui/client`. The assistant-ui AG-UI
controller/adapter semantics are synchronized from the official React package and
wrapped with a Vue/tap runtime facade.

## Status

Current baseline:

- AG-UI: `@ag-ui/client` / `@ag-ui/core` 1.0.5+
- assistant-ui core: 0.3.38+
- assistant-ui Vue: 0.0.8+
- upstream parity source: `assistant-ui/packages/react-ag-ui`
- upstream sync commit: `2352c46633480d7611a7020320fee6ef844e0aed`

CI currently runs the 32 framework-agnostic tests synchronized from
`@assistant-ui/react-ag-ui`: **524 upstream tests**, plus **5 local smoke tests**.

See [PARITY.md](./PARITY.md) for the React-to-Vue mapping and
[UPSTREAM.md](./UPSTREAM.md) for the synchronization policy.

## Architecture

```text
@assistant-ui/vue
        │
        ▼
AuiConfig / RuntimeAdapter
        │
        ▼
VueAgUiRuntimeController
        │
        ├── ExternalStoreRuntimeCore
        │
        └── AgUiThreadController
                  │
                  ├── snapshot/replay/history
                  ├── interrupts/resume/HITL
                  ├── tools/approval/deferred results
                  ├── reasoning/activity/subagents
                  ├── A2UI / MCP app handling
                  └── run lifecycle
                            │
                            ▼
                    @ag-ui/client
                            │
                            ▼
                       AG-UI server
```

This package does **not** parse SSE itself and does not reimplement AG-UI state
patching. `HttpAgent` / `AbstractAgent` remain the protocol and transport
boundary.

## Installation

For a workspace:

```json
{
  "dependencies": {
    "assistant-vue-ag-ui": "workspace:*",
    "@assistant-ui/vue": "^0.0.8",
    "vue": "^3.5.0"
  }
}
```

assistant-ui's shared runtime code references React hooks internally. In a Vue-only
Vite application, use the official tap standalone shim so React renders nothing and
does not need to be part of the application runtime:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: [
      {
        find: /^react\/compiler-runtime$/,
        replacement: "@assistant-ui/tap/standalone-shim/compiler-runtime",
      },
      {
        find: /^react$/,
        replacement: "@assistant-ui/tap/standalone-shim",
      },
    ],
  },
});
```

Keep `@types/react` available for the shared assistant-ui type surface:

```bash
pnpm add -D @types/react
```

## Basic Vue usage

```vue
<script setup lang="ts">
import { AuiConfig, AuiProvider } from "@assistant-ui/vue";
import { AGUIChat } from "assistant-vue-ag-ui";

const config = AuiConfig({
  threads: AGUIChat({
    url: "/api/agent",
    threadId: crypto.randomUUID(),
  }),
});
</script>

<template>
  <AuiProvider :config="config">
    <YourAssistantThread />
  </AuiProvider>
</template>
```

`AGUIChat()` is the recommended Vue entry point. It is a lifecycle-managed tap
resource: it creates one stable controller, loads history on mount, updates mutable
options, inherits surrounding runtime history/attachment adapters, and disposes the
controller when the resource is destroyed.

Your existing `@assistant-ui/vue` thread, message, composer, tool, attachment and
thread-list primitives remain unchanged.

## Use an existing AG-UI agent

Pass any `AbstractAgent`, including a customized `HttpAgent`:

```ts
import { HttpAgent } from "@ag-ui/client";
import { AGUIChat } from "assistant-vue-ag-ui";

const agent = new HttpAgent({
  url: "/api/agent",
  headers: {
    Authorization: `Bearer ${token}`,
  },
});

const config = AuiConfig({
  threads: AGUIChat({ agent }),
});
```

If `agent` is omitted, `AGUIChat` creates an `HttpAgent` from
`url / headers / threadId / initialMessages / initialState`.

## React-parity runtime options

The main options are the same runtime options used by
`@assistant-ui/react-ag-ui`:

```ts
threads: AGUIChat({
  url: "/api/agent",

  showThinking: true,
  joinStrategy: "concat-content",
  joinAdjacentAssistantMessages: false,

  getRunContext: ({ messages, runConfig }) => [
    {
      description: "current route",
      value: location.pathname,
    },
  ],

  // "full" is the AG-UI client-compatible default.
  resumeTranscript: "full",

  autoCancelPendingToolCalls: true,
  unstable_enableMessageQueue: true,

  isDisabled: false,
  isSendDisabled: false,
  suggestions: [],

  onError(error) {
    console.error(error);
  },

  adapters: {
    history,
    threadList,
    attachments,
    speech,
    dictation,
    voice,
    feedback,
  },
});
```

When `AGUIChat()` is hosted inside assistant-ui's resource tree, explicit
`adapters.history` and `adapters.attachments` win; otherwise they fall back to
the surrounding runtime adapters, matching the React adapter.

For compatibility with the original thin version of this repository, these
convenience options are also retained:

- `url`, `headers`, `threadId`, `initialMessages`, `initialState`
- static AG-UI `tools`
- `runParameters` for `tools / context / forwardedProps`
- `enableClientTools`

The controller still owns `threadId / runId / messages / state / resume`; legacy
`runParameters` cannot overwrite those protocol invariants.

## Interrupts / HITL

The Vue API keeps the React hook names. Reactive value hooks return Vue
`ComputedRef` values.

```ts
import {
  useAgUiInterrupts,
  useAgUiSubmitInterruptResponses,
  useAgUiSteerAway,
} from "assistant-vue-ag-ui";

const interrupts = useAgUiInterrupts();
const submit = useAgUiSubmitInterruptResponses();
const steerAway = useAgUiSteerAway();

async function approveFirst() {
  const interrupt = interrupts.value[0];
  if (!interrupt) return;

  await submit([
    {
      interruptId: interrupt.id,
      status: "resolved",
      payload: { approved: true },
    },
  ]);
}
```

The controller supports AG-UI interrupt outcomes, expiry/coverage semantics,
resume transcripts, approval gates, cancellation, steer-away, and interrupted
subagent runs.

## Shared AG-UI state

```ts
import { useAgUiState, useAgUiSetState } from "assistant-vue-ag-ui";

const state = useAgUiState<{ count: number }>();
const setState = useAgUiSetState<{ count: number }>();

setState((previous) => ({
  count: (previous?.count ?? 0) + 1,
}));

console.log(state.value);
```

`STATE_SNAPSHOT` and `STATE_DELTA` are handled through the same controller path
as the React adapter.

## A2UI actions

```ts
import { useAgUiSendA2uiAction } from "assistant-vue-ag-ui";

const sendA2uiAction = useAgUiSendA2uiAction();

sendA2uiAction({
  type: "submit",
  surfaceId: "checkout",
  value: { confirmed: true },
});
```

A2UI surface activities and deferred A2UI continuation are handled by the synced
React runtime core.

## Conversion helpers

The same conversion helpers are exported:

```ts
import {
  fromAgUiMessages,
  toAgUiMessages,
} from "assistant-vue-ag-ui";
```

They cover assistant/user/system/developer records, multimodal content, reasoning,
tool calls/results, nested/subagent messages, metadata, steps, and wire message ids.

## Programmatic controller

For code that does not use `AGUIChat()`, the lower-level controller is available:

```ts
import { RuntimeAdapter } from "@assistant-ui/core/store";
import { AuiConfig } from "@assistant-ui/vue";
import { createAgUiRuntimeController } from "assistant-vue-ag-ui";

const agui = createAgUiRuntimeController({
  url: "/api/agent",
  adapters: {
    history,
    attachments,
  },
});

await agui.start();

const config = AuiConfig({
  threads: RuntimeAdapter(agui.runtime),
});

// later
await agui.cancel();
agui.dispose();
```

The programmatic API has no surrounding resource context, so pass any
history/attachment adapters explicitly.

## Covered behavior

The synchronized runtime covers:

- run start/finish/error/cancel and superseded-run draining
- streamed text and stable optimistic assistant identity
- message snapshots, head movement and reconciliation during streaming
- shared state snapshots and JSON-patch deltas
- visible and opaque/encrypted reasoning
- tool calls, streamed arguments, results and deferred frontend results
- assistant-ui client tool execution ownership/deferral
- tool approval and server-side approval gates
- AG-UI interrupts, HITL responses, resume and steer-away
- A2UI surface activities/actions and continuation
- activity snapshot/delta events
- subagent lifecycle, nesting, snapshots and suspended subagent interrupts
- MCP tool results / MCP Apps metadata path
- history persistence, replay, reconnect and in-flight resume
- thread switching and `unstable_resume` hydration
- optional message queue behavior
- voice transcript append path
- attachment/speech/dictation/voice/feedback adapters
- multimodal AG-UI message conversion
- context injection, resume transcript selection and adjacent-assistant joining
- external-store shared options and runtime adapter inheritance

See [PARITY.md](./PARITY.md) for the exact public-API mapping.

## Tests

```bash
npm install
npm run typecheck
npm test
```

CI runs:

- 32 synchronized upstream runtime/adapter test files
- 524 upstream assertions/tests
- 5 local smoke tests
- a real TypeScript build against installed npm dependencies

The upstream suite is intentionally kept in-tree so future changes can be checked
against the same behavior expected by `@assistant-ui/react-ag-ui`.

## Upstream synchronization

The framework-neutral controller and adapter files live under
`src/upstream/runtime/`. They are derived from assistant-ui under its MIT license.

See:

- [UPSTREAM.md](./UPSTREAM.md)
- [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)

The Vue facade lives outside `src/upstream` so upstream synchronization and
Vue-specific lifecycle work stay separate.
