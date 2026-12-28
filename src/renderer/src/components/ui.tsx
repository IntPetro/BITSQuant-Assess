import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { UploadState } from "../../../shared/types";
import { capture } from "../lib/capture";
export const useCapture = () =>
  useSyncExternalStore(capture.subscribe, capture.getSnapshot);
export function useUploads(): UploadState {
  const [state, setState] = useState<UploadState>({
    pending: 0,
    total: 0,
    failing: false,
  });
  useEffect(() => window.assess.onUploads(setState), []);
  return state;
}
export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}
export function CameraView({ label }: { label: string }) {
  const { camera, cameraId } = useCapture();
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = capture.cameraStream;
  }, [camera, cameraId]);
  return <video ref={ref} autoPlay muted playsInline aria-label={label} />;
}
export function Meter({ level }: { level: number }) {
  return (
    <span className="meter" aria-hidden="true">
      <span style={{ transform: `scaleX(${level})` }} />
    </span>
  );
}
