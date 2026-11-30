# Upstream synchronization

The runtime semantics in `src/upstream/runtime/` are derived from:

- repository: `assistant-ui/assistant-ui`
- package: `packages/react-ag-ui`
- baseline commit: `2352c46633480d7611a7020320fee6ef844e0aed`
- license: MIT

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Vendored framework-neutral source

The synchronized production files are:

```text
runtime/AgUiThreadController.ts
runtime/agUiThreadState.ts
runtime/event-parser.ts
runtime/interrupt-internals.ts
runtime/logger.ts
runtime/mcp-tool-result.ts
runtime/types.ts
runtime/adapter/conversions.ts
runtime/adapter/replay-content.ts
runtime/adapter/run-aggregator.ts
runtime/adapter/subscriber.ts
runtime/adapter/tool-approval.ts
```

The framework-neutral upstream runtime/adapter test files are synchronized beside
those sources and executed with Vitest.

## Local changes to vendored production files

Keep local changes narrow and auditable:

1. remove the upstream `"use client"` directive from the framework-neutral
   controller;
2. change the diagnostic package label from `react-ag-ui` to
   `assistant-ag-ui`;
3. import `JoinStrategy` from `@assistant-ui/core/store` rather than the React
   entry point;
4. add explicit `.js` suffixes to relative imports because this repository
   emits native ESM directly with TypeScript;
5. add an optional `prepareRunInput` hook used only by the repository's legacy
   `tools/runParameters` compatibility layer.

When `prepareRunInput` is absent, the synced controller follows the upstream
React behavior.

## Vue-owned layer

Do not put Vue lifecycle behavior in `src/upstream`.

Vue-specific code lives in:

```text
src/resource.ts
src/runtime.ts
src/vue.ts
src/types.ts
```

That layer is responsible for:

- `AuiConfig` resource lifecycle;
- `ExternalStoreRuntimeCore` wiring;
- message queue wrapper lifecycle;
- thread-list switching wrapper lifecycle;
- runtime-adapter inheritance;
- Vue composables / `ComputedRef` APIs;
- convenience `HttpAgent` construction.

## Update procedure

When updating from assistant-ui:

1. record the new upstream commit;
2. diff the 12 production runtime/adapter files above;
3. apply upstream behavior changes before reapplying the five narrow local edits;
4. sync all framework-agnostic tests under `packages/react-ag-ui/src/runtime`
   and `runtime/adapter`;
5. compare `packages/react-ag-ui/src/useAgUiRuntime.ts`, `hooks.ts`,
   `agUiExtras.ts`, and `index.ts` against the Vue facade;
6. update [PARITY.md](./PARITY.md) for new public APIs/options;
7. run:

   ```bash
   npm install
   npm run typecheck
   npm test
   ```

8. do not delete or skip upstream tests simply to restore green CI.

The React wrapper remains the reference for wrapper lifecycle semantics; the
vendored controller remains the reference for protocol/runtime semantics.
