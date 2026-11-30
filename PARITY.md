# React parity matrix

This project targets behavioral parity with `@assistant-ui/react-ag-ui` while
using `@assistant-ui/vue` for rendering.

Baseline: assistant-ui commit
`2352c46633480d7611a7020320fee6ef844e0aed`.

## Public API

| React AG-UI | Vue adapter | Notes |
| --- | --- | --- |
| `useAgUiRuntime(options)` | `useAgUiRuntime(options)` | Vue composable; returns the same assistant runtime model. |
| React runtime provider usage | `AGUIChat(options)` in `AuiConfig` | Recommended Vue path; lifecycle-managed tap resource. |
| `useAgUiInterrupts()` | `useAgUiInterrupts()` | Vue returns `ComputedRef<readonly AgUiInterrupt[]>`. |
| `useAgUiSendA2uiAction()` | same name | Action function semantics preserved. |
| `useAgUiSubmitInterruptResponses()` | same name | Action function semantics preserved. |
| `useAgUiSteerAway()` | same name | Action function semantics preserved. |
| `useAgUiState()` | same name | Vue returns a `ComputedRef`. |
| `useAgUiSetState()` | same name | Accepts value or updater function. |
| `fromAgUiMessages` | same export | Synced implementation. |
| `toAgUiMessages` | same export | Synced implementation. |
| AG-UI runtime public types | re-exported | Interrupt, resume, outcome, extras, adapters and options. |

Vue-only additions:

- `AGUIChat(options)`
- `VueAgUiRuntimeController`
- `createAgUiRuntimeController(options)`
- `createAgUiRuntime(options)`
- `getAgUiRuntimeController(runtime)`
- `disposeAgUiRuntime(runtime)`
- convenience `url / headers / initial*` options for constructing `HttpAgent`

## Runtime option parity

| Capability | Status | Implementation |
| --- | --- | --- |
| `agent` | parity | Existing `AbstractAgent` accepted. |
| `showThinking` | parity | Synced controller. |
| `joinStrategy` | parity | Synced conversions/controller. |
| `joinAdjacentAssistantMessages` | parity | Synced snapshot conversion. |
| `getRunContext` | parity | Synced run-input builder. |
| `resumeTranscript` | parity | `full` / `appended` behavior from synced controller. |
| `autoCancelPendingToolCalls` | parity | Synced controller. |
| `unstable_enableMessageQueue` | parity | Vue facade mirrors React queue busy/idle lifecycle. |
| `onError` / `onCancel` | parity | Forwarded into synced controller. |
| `isDisabled` | parity | External-store shared option. |
| `isSendDisabled` | parity | External-store shared option and queue hold/release. |
| `suggestions` | parity | External-store shared option. |
| `unstable_capabilities` | parity | External-store shared option. |
| history adapter | parity | Explicit option or surrounding runtime fallback in `AGUIChat`. |
| attachment adapter | parity | Explicit option or surrounding runtime fallback in `AGUIChat`. |
| speech/dictation/voice/feedback adapters | parity | Passed through to ExternalStoreRuntime. |
| thread-list adapter | parity | Vue facade mirrors reset/switch/generation/unstable-resume path. |

## Protocol/runtime behavior

| Area | Status |
| --- | --- |
| text streaming | synced upstream core |
| messages snapshots / reconciliation | synced upstream core |
| state snapshot / delta | synced upstream core |
| reasoning / encrypted reasoning | synced upstream core |
| tool calls / streamed args / results | synced upstream core |
| deferred frontend tool results | synced upstream core |
| client-tool ownership | synced upstream core + ExternalStore tool tracker |
| tool approval | synced upstream core |
| interrupt / HITL / resume | synced upstream core |
| steer-away / pending tool cancellation | synced upstream core |
| A2UI surface/action continuation | synced upstream core |
| activity snapshot/delta | synced upstream core |
| subagent nesting / suspension / snapshots | synced upstream core |
| MCP result/app metadata | synced upstream core |
| history persistence / replay | synced upstream core |
| reconnect / in-flight resume | synced upstream core |
| voice transcript append | Vue facade to synced controller |
| multimodal conversion | synced conversions |
| message queue | Vue facade mirrors React wrapper |
| thread switching | Vue facade mirrors React wrapper |

## Intentional framework differences

These are API-shape differences, not missing AG-UI behavior:

1. Vue reactive read hooks return `ComputedRef` and are read with `.value`.
2. `AGUIChat()` is the preferred Vue `AuiConfig` resource entry instead of
   mounting a React hook/provider.
3. Vue-only applications alias `react` to
   `@assistant-ui/tap/standalone-shim`; React is not used for rendering.
4. Programmatic controllers created outside the assistant-ui resource tree cannot
   inherit provider adapters automatically; pass those adapters explicitly.

## Verification baseline

The repository carries the framework-agnostic upstream test suite under
`src/upstream/**/*.test.ts`.

Current CI baseline:

- 32 upstream test files passed
- 524 upstream tests passed
- 5 local smoke tests passed

A parity change should not remove or skip an upstream test to make CI green.
