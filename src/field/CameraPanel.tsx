import { useEffect, useRef, useState } from "react";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Text, View } from "react-native";
import type { CameraPanelProps } from "./cameraProps.ts";
import { Action, Panel, errorText, ui } from "./design.tsx";

/**
 * The camera panel is deliberately identity-blind about the current screen.
 * It binds each result to the task id handed in when the panel opened, so a
 * picture that resolves after the keeper has moved to another inspection
 * point still comes back tagged with the task that pressed the shutter.
 * Withdrawing the task unmounts the panel before the promise settles, and the
 * registry tombstones the id so any duplicate or late return is discarded.
 */
export function CameraPanel({ taskId, onPhoto, onWithdraw, onClose }: CameraPanelProps) {
  const [permission, request] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const camera = useRef<CameraView>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function photograph() {
    if (!camera.current || !ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await camera.current.takePictureAsync({ quality: 0.72 });
      if (!result) throw new Error("The camera returned no image.");
      if (mounted.current) onPhoto(taskId, result);
    } catch (failure) {
      if (mounted.current) setError(errorText(failure));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <Panel title={`Camera · ${taskId}`}>
      {permission?.granted ? (
        <>
          <CameraView ref={camera} facing="back" onCameraReady={() => setReady(true)}
            onMountError={event => setError(event.message)} style={{ height: 300, borderRadius: 8 }} />
          <Action text="Take photo" onPress={() => void photograph()} disabled={!ready || busy} primary />
        </>
      ) : (
        <>
          <Text style={ui.body}>Camera access is required for a live photograph.</Text>
          <Action text="Allow camera" disabled={permission?.canAskAgain === false}
            onPress={() => void request().catch(failure => setError(errorText(failure)))} />
          {permission?.canAskAgain === false && <Text style={ui.muted}>Enable camera access in device settings.</Text>}
        </>
      )}
      {error ? <Text style={ui.error} accessibilityRole="alert">{error}</Text> : null}
      <View style={ui.row}>
        <Action text="Close camera" onPress={() => onClose(taskId)} disabled={busy} />
        <Action text="Withdraw capture" onPress={() => onWithdraw(taskId)} disabled={busy} />
      </View>
    </Panel>
  );
}
