import { resource, useResource } from "@assistant-ui/tap";
import {
  useEffect,
  useState,
} from "@assistant-ui/tap/standalone-shim";
import {
  RuntimeAdapter,
  runtimeAdapterTransformScopes,
} from "@assistant-ui/core/store";
import { attachTransformScopes } from "@assistant-ui/store/client";
import { createAgUiRuntimeController } from "./runtime.js";
import type { CreateAgUiRuntimeOptions } from "./types.js";

const useAGUIChat = (options: CreateAgUiRuntimeOptions) => {
  const [controller] = useState(() => createAgUiRuntimeController(options));

  // AuiConfig resource entries are mounted for the client lifetime. Keep the
  // controller stable like the React adapter keeps AgUiThreadController in a
  // ref, but update its mutable options on each resource render.
  controller.updateOptions(options);

  useEffect(() => {
    void controller.start();
    return () => controller.dispose();
  }, [controller]);

  return useResource(RuntimeAdapter(controller.runtime));
};

/**
 * AuiConfig resource entry for a single AG-UI thread/runtime.
 *
 * @example
 * const config = AuiConfig({
 *   threads: AGUIChat({ url: "/api/agent" }),
 * });
 */
export const AGUIChat = resource(useAGUIChat);

attachTransformScopes(useAGUIChat, runtimeAdapterTransformScopes);
