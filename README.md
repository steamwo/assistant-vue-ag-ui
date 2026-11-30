# assistant-ag-ui

A small AG-UI runtime adapter for using an AG-UI backend with `@assistant-ui/vue`, without depending on `@assistant-ui/react-ag-ui`.

## Architecture

```text
@assistant-ui/vue
      ↓
RuntimeAdapter
      ↓
ExternalStoreRuntimeCore
      ↓
assistant-ag-ui projection layer
      ↓
@ag-ui/client / HttpAgent
      ↓
AG-UI server
```

`@ag-ui/client` remains the protocol reducer and source of truth for AG-UI `messages` and `state`. This package does **not** reimplement SSE parsing, JSON Patch state updates, message snapshots, or streamed tool-call aggregation.

The adapter currently targets:

- `@ag-ui/client` / `@ag-ui/core` `1.0.5+`
- `@assistant-ui/core` `0.3.38+` within the current `0.3.x` API line
- `@assistant-ui/vue` `0.0.8+`

## Install in a Vue app

When this repository is a workspace package:

```json
{
  "dependencies": {
    "assistant-ag-ui": "workspace:*",
    "@assistant-ui/vue": "^0.0.8"
  }
}
```

`@assistant-ui/vue` still needs React type declarations even when React itself is not used:

```bash
pnpm add -D @types/react
```

For a Vue/Vite app without React, keep assistant-ui's standalone shim aliases:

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
      { find: /^react$/, replacement: "@assistant-ui/tap/standalone-shim" },
    ],
  },
});
```

## Basic Vue usage

```vue
<script setup lang="ts">
import { AuiConfig, AuiProvider } from "@assistant-ui/vue";
import { AGUIChat } from "assistant-ag-ui";

const config = AuiConfig({
  threads: AGUIChat({
    url: "/api/agent",
    threadId: crypto.randomUUID(),
  }),
});
</script>

<template>
  <AuiProvider :config="config">
    <slot />
  </AuiProvider>
</template>
```

Existing Vue assistant-ui thread/composer primitives can stay unchanged.

## Headers / auth

```ts
threads: AGUIChat({
  url: "/api/agent",
  headers: {
    Authorization: `Bearer ${token}`,
  },
});
```

If auth changes while the component is alive, construct your own `HttpAgent` and pass `agent` so the application owns its lifecycle and configuration.

## Context, forwarded props and tools

```ts
threads: AGUIChat({
  url: "/api/agent",
  tools: agUiToolSchemas,
  runParameters: ({ state }) => ({
    context: [
      { description: "current route", value: location.pathname },
    ],
    forwardedProps: {
      locale: "zh-CN",
      stateVersion: (state as any)?.version,
    },
  }),
});
```

## Client-side tools

If assistant-ui has registered frontend tool executors and the AG-UI server leaves those calls unresolved for the frontend:

```ts
threads: AGUIChat({
  url: "/api/agent",
  tools: agUiToolSchemas,
  enableClientTools: true,
});
```

Tool results are converted to AG-UI `role: "tool"` messages. If one run leaves several frontend calls pending, the adapter waits for all of their results before starting the continuation run.

## Direct state / lifecycle access

Use the controller form when the application needs AG-UI shared state, explicit cancellation, or disposal:

```ts
import { RuntimeAdapter } from "@assistant-ui/core/store";
import { createAgUiRuntimeController } from "assistant-ag-ui";

const agui = createAgUiRuntimeController({
  url: "/api/agent",
  onStateChange(state) {
    console.log("AG-UI state", state);
  },
});

const config = AuiConfig({
  threads: RuntimeAdapter(agui.runtime),
});

// agui.getState()
// await agui.cancel()
// agui.dispose()
```

## Supported in v0.1

- AG-UI HTTP/SSE through `HttpAgent`
- text streaming
- `MESSAGES_SNAPSHOT`
- `STATE_SNAPSHOT` / `STATE_DELTA` through the AG-UI client reducer
- streamed tool calls and tool results
- assistant-ui tool-call rendering
- multiple pending frontend tools before continuation
- cancel
- regenerate/reload
- edit on a single active branch
- reasoning messages
- activity messages as `data` parts named `agui-activity/<activityType>`
- abort + `detachActiveRun()` coordination before replacement runs, avoiding old-stream/new-stream races

## Deliberate v0.1 limitations

1. **Outbound messages are text-only.** Incoming multimodal AG-UI user snapshots are only partially projected.
2. **Single active thread/branch.** `threadId` identifies the AG-UI conversation, but this package does not implement an assistant-ui thread-list persistence layer.
3. **No AG-UI interrupt/HITL projection yet.** Ordinary unresolved tool calls work; AG-UI interrupt/resume should be implemented as a separate capability.
4. **Reasoning is a separate assistant message.** It is not merged into the following text bubble.
5. `ExternalStoreRuntimeCore` and `AssistantRuntimeImpl` come from `@assistant-ui/core/internal`; keep assistant-ui versions pinned/controlled when upgrading.

## Development

```bash
npm run typecheck
npm run build
npm test
```

The pure projection tests cover tool-result folding, pending tool status, streaming status, and error status. Runtime behavior has also been exercised with a mock `AbstractAgent` for multi-tool continuation and cancellation/detach sequencing.
