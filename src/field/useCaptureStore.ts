import { useSyncExternalStore } from "react";
import { createCaptureStore } from "../journal/capture-store.ts";
import type { CaptureStore, CaptureTask } from "../journal/capture-store.ts";

/**
 * Module-level capture registry. Capture drafts are active form state, not
 * workbook evidence, so they live in memory for the app session. Keeping the
 * registry outside a screen means switching objects, inspection points or
 * tabs never abandons an in-flight camera task or its returned photograph.
 */
export const captureStore: CaptureStore = createCaptureStore();

export function useCaptureStore(): CaptureStore {
  useSyncExternalStore(captureStore.subscribe, captureStore.snapshot);
  return captureStore;
}

export function useCaptureTask(taskId: string | null): CaptureTask | null {
  useSyncExternalStore(captureStore.subscribe, captureStore.snapshot);
  return taskId ? captureStore.get(taskId) ?? null : null;
}
