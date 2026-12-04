import type { CameraCapturedPicture } from "expo-camera";

export type CameraPanelProps = {
  /**
   * The capture task that owns this camera panel. The panel never decides
   * where a photograph belongs: every result is handed back with this id so
   * the registry can route it to the task created when the shutter flow began,
   * even if the keeper has since opened another object or inspection point.
   */
  taskId: string;
  onPhoto: (taskId: string, picture: CameraCapturedPicture) => void;
  /** Withdraw the owning task (the capture must not produce a draft later). */
  onWithdraw: (taskId: string) => void;
  /** Dismiss the panel without withdrawing a task whose photo already arrived. */
  onClose: (taskId: string) => void;
};
