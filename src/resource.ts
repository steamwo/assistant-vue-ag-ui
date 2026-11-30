import { resource, useResource } from "@assistant-ui/tap";
import { useEffect, useState } from "react";
import {
  RuntimeAdapter,
  runtimeAdapterTransformScopes,
} from "@assistant-ui/core/store";
import { useRuntimeAdapters } from "@assistant-ui/core/react";
import { attachTransformScopes } from "@assistant-ui/store/client";
import { createAgUiRuntimeController } from "./runtime.js";
import type { CreateAgUiRuntimeOptions } from "./types.js";

const useAGUIChat = (options: CreateAgUiRuntimeOptions) => {
  const runtimeAdapters = useRuntimeAdapters();
  const resolvedOptions: CreateAgUiRuntimeOptions = {
    ...options,
    adapters: {
      ...options.adapters,
      history: options.adapters?.history ?? runtimeAdapters?.history,
      attachments:
        options.adapters?.attachments ?? runtimeAdapters?.attachments,
    },
  };

  const [controller] = useState(() =>
    createAgUiRuntimeController(resolvedOptions),
  );

  // Match the React adapter's runtime-context inheritance: explicit adapters
  // win, then history/attachments fall back to the surrounding runtime.
  controller.updateOptions(resolvedOptions);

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
