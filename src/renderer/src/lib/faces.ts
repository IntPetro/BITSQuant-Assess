import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import type { Point } from "./rules";
export type Faces = Point[][];
let loading: Promise<(video: HTMLVideoElement) => Faces> | null = null;
// Runs entirely on this computer. Frames are looked at and thrown away.
export const faceDetector = () =>
  (loading ||= (async () => {
    const detector = await FaceDetector.createFromOptions(
      {
        wasmLoaderPath: new URL(
          "/vision/vision_wasm_internal.js",
          location.href,
        ).href,
        wasmBinaryPath: new URL(
          "/vision/vision_wasm_internal.wasm",
          location.href,
        ).href,
      } as Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
      {
        baseOptions: { modelAssetPath: "/face.tflite", delegate: "CPU" },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.55,
      },
    );
    let last = 0;
    return (video: HTMLVideoElement) => {
      last = Math.max(last + 1, performance.now());
      return detector
        .detectForVideo(video, last)
        .detections.map((d) => d.keypoints.map(({ x, y }) => ({ x, y })));
    };
  })().catch((e) => {
    loading = null;
    throw e;
  }));
