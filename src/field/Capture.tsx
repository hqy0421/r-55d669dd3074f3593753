import { useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import type { CameraCapturedPicture } from "expo-camera";
import type { Media, ObjectRecord } from "../assessment/evidence.ts";
import { calibrate, traceLength } from "../optics/geometry.ts";
import type { Point } from "../optics/geometry.ts";
import { photosFor } from "../journal/sample.ts";
import type { Session } from "../journal/workbook.ts";
import { draftRuler, taskLabel } from "../journal/capture-store.ts";
import type { CaptureTask } from "../journal/capture-store.ts";
import { Action, Entry, Panel, errorText, ui } from "./design.tsx";
import { CameraPanel } from "./CameraPanel";
import { PhotoCanvas } from "./PhotoCanvas.tsx";
import { keepPhoto } from "./photo.ts";
import { useCaptureStore } from "./useCaptureStore.ts";

const names: Record<string, string> = {
  "vessel-initial": "Front",
  "vessel-repeat": "Front follow-up",
  "vessel-oblique": "Oblique",
  "paper-front": "Paper study",
};

export function Capture({ object, session }: { object: ObjectRecord; session: Session }) {
  const store = useCaptureStore();
  const [anchor, setAnchor] = useState(object.anchors[0].id);
  const [modeByTask, setModeByTask] = useState<Record<string, "ruler" | "trace">>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const cameraTaskId = store.cameraTaskId();
  const cameraTask = cameraTaskId ? store.get(cameraTaskId) ?? null : null;
  const drafts = store.tasksFor(object.id, anchor);
  const pending = store.pendingFor(object.id);

  // The same Capture screen instance is reused when the top-level object
  // switches; keep the selected inspection point valid for the new object.
  useEffect(() => {
    if (!object.anchors.some(item => item.id === anchor)) {
      setAnchor(object.anchors[0].id);
      setError("");
      setMessage("");
    }
  }, [object, anchor]);

  function modeFor(task: CaptureTask) {
    return modeByTask[task.id] ?? "ruler";
  }

  function openCamera() {
    const task = store.openCamera({ objectId: object.id, anchorId: anchor });
    store.setCameraOpen(task.id);
    setError("");
    setMessage("");
  }

  function openSample(media: Media) {
    store.openSample({ objectId: object.id, anchorId: anchor }, media);
    setError("");
    setMessage("");
  }

  async function handlePhoto(taskId: string, picture: CameraCapturedPicture) {
    try {
      const media = await keepPhoto(picture);
      // The registry ignores the result if this task was withdrawn while the
      // camera was in flight, so a late return can never revive a draft.
      store.resolveCamera(taskId, media);
      store.setCameraOpen(null);
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  function closeCamera(taskId: string) {
    const task = store.get(taskId);
    // Closing while the capture is still pending withdraws it: no photograph
    // may land in a draft the keeper already walked away from.
    if (task?.status === "pending") store.withdraw(taskId);
    store.setCameraOpen(null);
  }

  async function saveDraft(task: CaptureTask) {
    if (busyId) return;
    const ruler = draftRuler(task);
    if (task.marks.length === 1 || (!ruler && (task.mm.trim() || task.verified))) {
      setError("Complete both ruler points or clear the ruler.");
      return;
    }
    setBusyId(task.id);
    setError("");
    setMessage("");
    try {
      const result = await session.submit({
        kind: "observe",
        value: {
          objectId: task.objectId,
          anchorId: task.anchorId,
          media: task.media!,
          view: task.view,
          ruler,
          trace: task.trace,
          note: task.note.trim(),
          capturedAt: Date.now(),
        },
      });
      store.consume(task.id);
      const label = object.anchors.find(item => item.id === task.anchorId)?.label ?? task.anchorId;
      setMessage(`Saved ${result.observations.at(-1)?.id} for ${label}.`);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <View style={ui.stack}>
      <Text style={ui.title}>Capture condition</Text>
      <Panel title="Inspection point">
        <View style={ui.row}>
          {object.anchors.map(item => <Action key={item.id} text={item.label} selected={anchor === item.id}
            disabled={busyId !== null} onPress={() => {
              if (item.id === anchor) return;
              setAnchor(item.id);
              setError("");
              setMessage("");
            }} />)}
        </View>
        <Text style={ui.muted}>{object.anchors.find(item => item.id === anchor)?.description}</Text>
      </Panel>

      {pending.length > 0 && (
        <Panel title="Photographs still coming back">
          <Text style={ui.muted}>
            Camera captures in flight stay attached to their original inspection point.
          </Text>
          {pending.map(task => (
            <View key={task.id} style={[ui.row, ui.standout]}>
              <Text style={ui.body}>{taskLabel(task, object)}</Text>
              <Action text="Withdraw capture" disabled={busyId !== null}
                onPress={() => store.withdraw(task.id)} />
            </View>
          ))}
        </Panel>
      )}

      <Panel title="Photograph">
        <View style={ui.row}>
          {Platform.OS !== "web" && (
            <Action text="Open camera" disabled={busyId !== null || cameraTaskId !== null} onPress={openCamera} />
          )}
          {photosFor(object).map(photo => <Action key={photo.ref} text={names[photo.ref]}
            disabled={busyId !== null} onPress={() => openSample(photo)} />)}
        </View>
        <Text style={ui.muted}>
          Sample photographs are included for offline practice. Each capture opens its own draft;
          switching inspection points or objects keeps every draft and pending capture in place.
        </Text>
      </Panel>

      {cameraTask && cameraTask.status === "pending" && (
        <CameraPanel taskId={cameraTask.id}
          onPhoto={(taskId, picture) => void handlePhoto(taskId, picture)}
          onWithdraw={taskId => { store.withdraw(taskId); store.setCameraOpen(null); }}
          onClose={closeCamera} />
      )}

      {drafts.length === 0 && (
        <Text style={ui.muted}>No draft for this inspection point yet. Open the camera or pick a sample photograph.</Text>
      )}
      {drafts.map(task => (
        <DraftCard key={task.id} task={task} object={object}
          mode={modeFor(task)} setMode={mode => setModeByTask({ ...modeByTask, [task.id]: mode })}
          busy={busyId === task.id} anyBusy={busyId !== null}
          onSave={() => void saveDraft(task)} onWithdraw={() => store.withdraw(task.id)}
          onPatch={patch => store.update(task.id, patch)} />
      ))}

      {message ? <Text style={ui.body} accessibilityLiveRegion="polite">{message}</Text> : null}
      {error ? <Text style={ui.error} accessibilityRole="alert">{error}</Text> : null}
    </View>
  );
}

function DraftCard({ task, object, mode, setMode, busy, anyBusy, onSave, onWithdraw, onPatch }: {
  task: CaptureTask;
  object: ObjectRecord;
  mode: "ruler" | "trace";
  setMode: (mode: "ruler" | "trace") => void;
  busy: boolean;
  anyBusy: boolean;
  onSave: () => void;
  onWithdraw: () => void;
  onPatch: (patch: Partial<Pick<CaptureTask, "view" | "marks" | "trace" | "mm" | "verified" | "note">>) => void;
}) {
  const media = task.media!;
  const ruler = draftRuler(task);
  const length = traceLength(media, task.trace, calibrate(media, ruler));

  function mark(point: Point) {
    if (mode === "trace") onPatch({ trace: [...task.trace, point] });
    else {
      onPatch({ marks: task.marks.length === 2 ? [point] : [...task.marks, point], verified: false });
    }
  }

  return (
    <Panel title={taskLabel(task, object)}>
      <View style={ui.row}>
        {(["front", "reverse", "oblique"] as const).map(direction =>
          <Action key={direction} text={direction} selected={task.view === direction}
            disabled={anyBusy} onPress={() => onPatch({ view: direction })} />)}
      </View>
      <View style={ui.row}>
        <Action text="Ruler points" selected={mode === "ruler"} disabled={anyBusy} onPress={() => setMode("ruler")} />
        <Action text="Crack points" selected={mode === "trace"} disabled={anyBusy} onPress={() => setMode("trace")} />
        <Action text={mode === "ruler" ? "Clear ruler" : "Clear crack"} disabled={anyBusy}
          onPress={() => {
            if (mode === "ruler") onPatch({ marks: [], mm: "", verified: false });
            else onPatch({ trace: [] });
          }} />
      </View>
      <Text style={ui.muted}>{mode === "ruler"
        ? "Tap two marks a known distance apart on the ruler (gold)."
        : "Tap along the visible crack in order (red). Leave blank if it cannot be traced."}</Text>
      <PhotoCanvas media={media} ruler={task.marks} trace={task.trace} onMark={anyBusy ? undefined : mark} />
      <Entry label="Ruler distance (mm)" value={task.mm}
        onChange={value => onPatch({ mm: value, verified: false })} decimal />
      <Action text="Ruler verified in the object plane" selected={task.verified}
        disabled={anyBusy || task.marks.length !== 2} onPress={() => onPatch({ verified: !task.verified })} />
      <Text style={ui.body}>{length === null ? "No reliable crack length." : `Crack length ${length.toFixed(2)} mm`}</Text>
      <Entry label="Observation note" value={task.note} onChange={text => onPatch({ note: text })} multiline />
      <View style={ui.row}>
        <Action text="Save observation" onPress={onSave} disabled={anyBusy} primary />
        <Action text="Withdraw draft" onPress={onWithdraw} disabled={anyBusy} />
      </View>
      {busy ? <Text style={ui.muted}>Saving…</Text> : null}
    </Panel>
  );
}
