import type { Media, ObjectRecord } from "../assessment/evidence.ts";
import type { Point, Ruler, View } from "../optics/geometry.ts";

/**
 * Capture tasks are the unit of ownership for a field photograph.
 *
 * A task is created for one object/inspection-point pair at the moment the
 * keeper starts a capture. The camera promise resolves later, possibly after
 * the keeper has moved to another object or opened another capture for an
 * anchor with the same label. Every late result is routed back by task id, so
 * the photograph and the ruler entered afterwards always stay with the task
 * that owns them instead of the anchor that happens to be on screen.
 */

export type CaptureStatus = "pending" | "ready" | "withdrawn";

export type CaptureTask = {
  id: string;
  objectId: string;
  anchorId: string;
  source: "camera" | "sample";
  status: CaptureStatus;
  /** Media is absent while a camera capture is still in flight. */
  media: Media | null;
  view: View;
  marks: Point[];
  trace: Point[];
  mm: string;
  verified: boolean;
  note: string;
  /** Monotonic sequence used to keep draft rows in creation order. */
  seq: number;
};

export type CaptureStore = {
  /** Open a camera capture. The task stays pending until the camera returns. */
  openCamera: (ref: { objectId: string; anchorId: string }) => CaptureTask;
  /** Attach a sample photograph immediately as a ready task. */
  openSample: (ref: { objectId: string; anchorId: string }, media: Media) => CaptureTask;
  /**
   * Resolve a pending camera task with the returned photograph.
   * Unknown, already resolved or withdrawn task ids are ignored. A withdrawn
   * capture can never reappear, and a duplicate/late return cannot replace a
   * photograph already held by another draft.
   */
  resolveCamera: (taskId: string, media: Media) => CaptureTask | null;
  /** Withdraw a capture. Pending tasks are tombstoned so late returns die. */
  withdraw: (taskId: string) => void;
  /** Record which camera panel is open, independently of task lifecycle. */
  setCameraOpen: (taskId: string | null) => void;
  update: (taskId: string, patch: Partial<Pick<CaptureTask, "view" | "marks" | "trace" | "mm" | "verified" | "note">>) => void;
  /** Remove a draft after its observation has been saved to the workbook. */
  consume: (taskId: string) => void;
  get: (taskId: string) => CaptureTask | undefined;
  tasksFor: (objectId: string, anchorId: string) => CaptureTask[];
  pendingFor: (objectId: string) => CaptureTask[];
  /** Stable snapshot reference; only changes when the task list changes. */
  snapshot: () => CaptureTask[];
  cameraTaskId: () => string | null;
  subscribe: (listener: () => void) => () => void;
};

function defaultView(media: Media): View {
  return media.ref === "vessel-oblique" ? "oblique" : "front";
}

export function createCaptureStore(clock: () => number = Date.now): CaptureStore {
  let seq = 0;
  let cameraOpenId: string | null = null;
  let tasks: CaptureTask[] = [];
  let snapshot: CaptureTask[] = [];
  const listeners = new Set<() => void>();

  function emit() {
    snapshot = [...tasks].sort((a, b) => a.seq - b.seq);
    listeners.forEach(listener => listener());
  }

  function nextId() {
    seq += 1;
    return `capture-${clock()}-${seq}`;
  }

  function replace(nextTask: CaptureTask | null) {
    tasks = nextTask ? tasks.map(item => item.id === nextTask.id ? nextTask : item) : tasks;
  }

  function open(ref: { objectId: string; anchorId: string }, source: "camera" | "sample", media: Media | null): CaptureTask {
    const task: CaptureTask = {
      id: nextId(),
      objectId: ref.objectId,
      anchorId: ref.anchorId,
      source,
      status: media ? "ready" : "pending",
      media,
      view: media ? defaultView(media) : "front",
      marks: [],
      trace: [],
      mm: "",
      verified: false,
      note: "",
      seq,
    };
    tasks = [...tasks, task];
    emit();
    return task;
  }

  return {
    openCamera(ref) {
      return open(ref, "camera", null);
    },

    openSample(ref, media) {
      return open(ref, "sample", media);
    },

    resolveCamera(taskId, media) {
      const task = tasks.find(item => item.id === taskId);
      // A withdrawn task is kept as a tombstone: its late return is dropped.
      // A ready/absent task means the return is duplicate or stale.
      if (!task || task.status !== "pending" || task.media) return null;
      const resolved: CaptureTask = { ...task, status: "ready", media, view: defaultView(media) };
      replace(resolved);
      emit();
      return resolved;
    },

    withdraw(taskId) {
      const task = tasks.find(item => item.id === taskId);
      if (!task || task.status === "withdrawn") return;
      const withdrawn: CaptureTask = { ...task, status: "withdrawn", media: null };
      replace(withdrawn);
      if (cameraOpenId === taskId) cameraOpenId = null;
      emit();
    },

    setCameraOpen(taskId) {
      if (cameraOpenId === taskId) return;
      cameraOpenId = taskId;
      emit();
    },

    update(taskId, patch) {
      const task = tasks.find(item => item.id === taskId);
      if (!task || task.status !== "ready") return;
      replace({ ...task, ...patch });
      emit();
    },

    consume(taskId) {
      const remaining = tasks.filter(item => item.id !== taskId);
      if (remaining.length === tasks.length) return;
      tasks = remaining;
      if (cameraOpenId === taskId) cameraOpenId = null;
      emit();
    },

    get(taskId) {
      return tasks.find(item => item.id === taskId);
    },

    tasksFor(objectId, anchorId) {
      return snapshot
        .filter(item => item.status === "ready" && item.objectId === objectId && item.anchorId === anchorId);
    },

    pendingFor(objectId) {
      return snapshot
        .filter(item => item.status === "pending" && item.objectId === objectId);
    },

    snapshot() {
      return snapshot;
    },

    cameraTaskId() {
      return cameraOpenId;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** Ruler assembled from a draft's two marks, matching evidence validation. */
export function draftRuler(task: CaptureTask): Ruler | null {
  return task.marks.length === 2
    ? { from: task.marks[0], to: task.marks[1], millimeters: Number(task.mm), verified: task.verified }
    : null;
}

export function taskLabel(task: CaptureTask, object: ObjectRecord): string {
  const anchor = object.anchors.find(item => item.id === task.anchorId)?.label ?? task.anchorId;
  const source = task.source === "camera" ? "Camera" : "Sample";
  return `${source} · ${anchor} · ${task.id}`;
}
