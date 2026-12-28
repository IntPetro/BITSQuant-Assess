import type { MediaKind, Policy } from "../../../shared/types";
import { isVirtualCamera, Sustained, turn, TURNED, Voice } from "./rules";
import { faceDetector, type Faces } from "./faces";
const SEGMENT = 30000;
// Chosen by eye: the smallest settings where a face, a phone in a hand and the
// text of a question are all still clear. At one frame a second text smears.
const RATE = { camera: 8, screen: 2 };
const BITS = { camera: 50000, screen: 60000, sound: 16000 };
const pick = (types: string[]) =>
  types.find((type) => MediaRecorder.isTypeSupported(type));
export type Snapshot = {
  camera: "off" | "starting" | "on" | "lost";
  microphone: "off" | "starting" | "on" | "lost";
  screen: "off" | "starting" | "on" | "lost";
  virtualCamera: boolean;
  faces: number;
  /** The face check cannot run on this computer. */
  blind: boolean;
  dark: boolean;
  talking: boolean;
  level: number;
  heard: boolean;
  hint: "face" | "faces" | "dark" | "away" | "talking" | null;
  cameraId: string;
  microphoneId: string;
  error: { camera?: string; microphone?: string; screen?: string };
};
const initial: Snapshot = {
  camera: "off",
  microphone: "off",
  screen: "off",
  virtualCamera: false,
  faces: -1,
  blind: false,
  dark: false,
  talking: false,
  level: 0,
  heard: false,
  hint: null,
  cameraId: "",
  microphoneId: "",
  error: {},
};
const explain = (e: unknown, thing: string) => {
  const name = (e as DOMException)?.name;
  if (name === "NotAllowedError")
    return `This app isn’t allowed to use your ${thing}.`;
  if (name === "NotFoundError") return `No ${thing} was found.`;
  if (name === "NotReadableError")
    return `Your ${thing} is being used by another program. Close it and try again.`;
  return `Your ${thing} could not be started.`;
};
// Owns the camera, microphone and screen for the whole visit: the setup screen
// starts them and the assessment keeps using the same streams.
class Capture {
  snapshot: Snapshot = initial;
  cameraStream: MediaStream | null = null;
  // A slower copy for the recording. The face check keeps the original.
  private cameraCopy: MediaStreamTrack | null = null;
  private microphoneStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private listeners = new Set<() => void>();
  private recorders = new Map<
    MediaKind,
    { recorder: MediaRecorder; timer: number }
  >();
  private handing = new Set<Promise<void>>();
  private recording = false;
  private policy: Policy | null = null;
  private eye: HTMLVideoElement | null = null;
  private watcher = 0;
  private listener = 0;
  private audio: AudioContext | null = null;
  private looking = false;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.snapshot;
  private set(change: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const fn of this.listeners) fn();
    if (this.recording) this.share();
  }
  private share() {
    window.assess.media({
      camera: this.snapshot.camera === "on",
      microphone: this.snapshot.microphone === "on",
      screen: this.snapshot.screen === "on",
      faces: this.snapshot.faces,
    });
  }
  async startCamera(id = this.snapshot.cameraId) {
    this.set({
      camera: "starting",
      error: { ...this.snapshot.error, camera: undefined },
    });
    stop(this.cameraStream);
    this.cameraCopy?.stop();
    this.cameraCopy = null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 15, max: 30 },
          ...(id ? { deviceId: { exact: id } } : {}),
        },
      });
      const track = stream.getVideoTracks()[0]!;
      const copy = track.clone();
      // A camera that refuses is recorded at its own rate instead.
      await copy.applyConstraints({ frameRate: RATE.camera }).catch(() => {});
      this.cameraCopy = copy;
      this.cameraStream = stream;
      track.onended = () => this.lost("camera");
      const virtual = isVirtualCamera(track.label);
      this.set({
        camera: "on",
        cameraId: track.getSettings().deviceId || "",
        virtualCamera: virtual,
      });
      if (this.recording) {
        window.assess.report("camera_restored");
        if (virtual)
          window.assess.report("virtual_camera", {
            name: track.label.slice(0, 100),
          });
      }
      this.watch();
      this.restart("camera");
    } catch (e) {
      this.cameraStream = null;
      this.set({
        camera: this.recording ? "lost" : "off",
        error: { ...this.snapshot.error, camera: explain(e, "camera") },
      });
    }
  }
  async startMicrophone(id = this.snapshot.microphoneId) {
    this.set({
      microphone: "starting",
      heard: false,
      error: { ...this.snapshot.error, microphone: undefined },
    });
    stop(this.microphoneStream);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Processing meant for calls removes the quiet voices we want kept.
          noiseSuppression: false,
          echoCancellation: false,
          autoGainControl: true,
          ...(id ? { deviceId: { exact: id } } : {}),
        },
      });
      const track = stream.getAudioTracks()[0]!;
      this.microphoneStream = stream;
      track.onended = () => this.lost("microphone");
      this.set({
        microphone: "on",
        microphoneId: track.getSettings().deviceId || "",
      });
      if (this.recording) window.assess.report("microphone_restored");
      this.listen(stream);
      this.restart("camera");
    } catch (e) {
      this.microphoneStream = null;
      this.set({
        microphone: this.recording ? "lost" : "off",
        error: { ...this.snapshot.error, microphone: explain(e, "microphone") },
      });
    }
  }
  // Must be called from a click: browsers require one before sharing a screen.
  async startScreen() {
    this.set({
      screen: "starting",
      error: { ...this.snapshot.error, screen: undefined },
    });
    stop(this.screenStream);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { max: 1280 },
          height: { max: 800 },
          frameRate: { max: RATE.screen },
        },
        audio: false,
      });
      const track = stream.getVideoTracks()[0]!;
      track.contentHint = "text";
      this.screenStream = stream;
      track.onended = () => this.lost("screen");
      this.set({ screen: "on" });
      if (this.recording) window.assess.report("screen_restored");
      this.restart("screen");
    } catch {
      this.screenStream = null;
      this.set({
        screen: this.recording ? "lost" : "off",
        error: {
          ...this.snapshot.error,
          screen: "This app isn’t allowed to record your screen.",
        },
      });
    }
  }
  private lost(kind: "camera" | "microphone" | "screen") {
    if (this.snapshot[kind] !== "on") return;
    this.set({ [kind]: "lost" });
    if (kind === "camera") {
      this.cameraStream = null;
      this.cameraCopy?.stop();
      this.cameraCopy = null;
      this.set({ faces: -1, hint: null, dark: false });
    }
    if (kind === "microphone") this.microphoneStream = null;
    if (kind === "screen") this.screenStream = null;
    if (!this.recording) return;
    window.assess.report(`${kind}_lost`);
    this.restart(kind === "screen" ? "screen" : "camera");
  }
  // ---- Recording ----
  record(policy: Policy) {
    if (this.recording) return;
    this.policy = policy;
    this.recording = true;
    this.share();
    this.restart("camera");
    this.restart("screen");
    if (policy.camera && policy.faceChecks && this.snapshot.blind)
      window.assess.report("face_check_off");
  }
  private streamFor(kind: MediaKind) {
    if (kind === "screen")
      return this.policy?.screen ? this.screenStream : null;
    const tracks = [
      ...(this.policy?.camera && this.cameraCopy ? [this.cameraCopy] : []),
      ...(this.policy?.microphone
        ? this.microphoneStream?.getAudioTracks() || []
        : []),
    ].filter((t) => t.readyState === "live");
    return tracks.length ? new MediaStream(tracks) : null;
  }
  private restart(kind: MediaKind) {
    if (!this.recording) return;
    this.halt(kind);
    this.segment(kind);
  }
  private halt(kind: MediaKind) {
    const current = this.recorders.get(kind);
    if (!current) return;
    window.clearTimeout(current.timer);
    this.recorders.delete(kind);
    if (current.recorder.state !== "inactive") current.recorder.stop();
  }
  // Each clip is a complete file that plays on its own. The next one starts
  // before the last one stops, so nothing is missed in between.
  private segment(kind: MediaKind) {
    const stream = this.streamFor(kind);
    if (!stream) return;
    const video = stream.getVideoTracks().length > 0;
    const mimeType = video
      ? pick(
          kind === "screen"
            ? ["video/webm;codecs=vp9", "video/webm;codecs=vp8"]
            : [
                "video/webm;codecs=vp9,opus",
                "video/webm;codecs=vp8,opus",
                "video/webm",
              ],
        )
      : pick(["audio/webm;codecs=opus", "audio/webm"]);
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: BITS[kind],
      audioBitsPerSecond: BITS.sound,
    });
    const chunks: Blob[] = [];
    let started = Date.now(),
      steady = performance.now();
    const saved = new Promise<void>((resolve) => {
      recorder.onstart = () => {
        started = Date.now();
        steady = performance.now();
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () =>
        window.assess.report("recording_failed", { kind });
      recorder.onstop = async () => {
        const durationMs = performance.now() - steady;
        try {
          if (chunks.length)
            await window.assess.segment(
              {
                kind,
                mime: video ? "video/webm" : "audio/webm",
                startedAt: new Date(started).toISOString(),
                durationMs,
              },
              await new Blob(chunks).arrayBuffer(),
            );
        } finally {
          resolve();
        }
      };
    });
    this.handing.add(saved);
    void saved.finally(() => this.handing.delete(saved));
    recorder.start();
    const timer = window.setTimeout(() => {
      if (this.recorders.get(kind)?.recorder !== recorder) return;
      this.recorders.delete(kind);
      this.segment(kind);
      if (recorder.state !== "inactive") recorder.stop();
    }, SEGMENT);
    this.recorders.set(kind, { recorder, timer });
  }
  /** Stops everything and resolves once the last clips are safely handed over. */
  async stop() {
    this.halt("camera");
    this.halt("screen");
    this.recording = false;
    // Bounded: a stuck encoder must never hold up handing in.
    await Promise.race([
      Promise.all(this.handing),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    this.release();
  }
  release() {
    window.clearInterval(this.watcher);
    window.clearInterval(this.listener);
    this.watcher = this.listener = 0;
    void this.audio?.close();
    this.audio = null;
    for (const s of [
      this.cameraStream,
      this.microphoneStream,
      this.screenStream,
    ])
      stop(s);
    this.cameraCopy?.stop();
    this.cameraCopy = null;
    this.cameraStream = this.microphoneStream = this.screenStream = null;
    this.eye?.remove();
    this.eye = null;
    this.set(initial);
  }
  // ---- Watching ----
  private watch() {
    if (!this.cameraStream) return;
    this.eye ||= Object.assign(document.createElement("video"), {
      muted: true,
      playsInline: true,
    });
    this.eye.srcObject = this.cameraStream;
    void this.eye.play().catch(() => {});
    if (this.watcher) return;
    const missing = new Sustained(8000),
      several = new Sustained(3000),
      away = new Sustained(7000),
      covered = new Sustained(5000);
    const canvas = new OffscreenCanvas(32, 24),
      pen = canvas.getContext("2d", { willReadFrequently: true })!;
    let failures = 0;
    this.watcher = window.setInterval(async () => {
      if (
        this.looking ||
        !this.eye ||
        this.eye.readyState < 2 ||
        !this.cameraStream
      )
        return;
      this.looking = true;
      try {
        pen.drawImage(this.eye, 0, 0, 32, 24);
        const { data } = pen.getImageData(0, 0, 32, 24);
        let light = 0;
        for (let i = 0; i < data.length; i += 4)
          light += (data[i]! * 2 + data[i + 1]! * 5 + data[i + 2]!) / 8;
        const dark = light / (data.length / 4) < 14;
        const faces: Faces | null = await faceDetector()
          .then((detect) => detect(this.eye!))
          .catch((e: unknown) => {
            console.error("Face check failed", e);
            return null;
          });
        if (!this.cameraStream) return;
        failures = faces ? 0 : failures + 1;
        const count = faces ? faces.length : -1,
          turned = count === 1 && turn(faces![0]!) > TURNED,
          now = performance.now();
        const report = (
          type:
            | "face_missing"
            | "multiple_faces"
            | "looking_away"
            | "camera_covered",
          seconds: number | null,
          extra = {},
        ) => {
          if (
            seconds !== null &&
            this.recording &&
            (type === "camera_covered" || this.policy?.faceChecks)
          )
            window.assess.report(type, { seconds, ...extra });
        };
        report("camera_covered", covered.update(dark, now));
        report("face_missing", missing.update(count === 0 && !dark, now));
        report("multiple_faces", several.update(count > 1, now), {
          faces: Math.max(2, count),
        });
        report("looking_away", away.update(turned, now));
        this.set({
          faces: count,
          blind: failures >= 5,
          dark,
          hint: covered.showing
            ? "dark"
            : several.showing
              ? "faces"
              : missing.showing
                ? "face"
                : away.showing
                  ? "away"
                  : null,
        });
      } finally {
        this.looking = false;
      }
    }, 1000);
  }
  private listen(stream: MediaStream) {
    window.clearInterval(this.listener);
    void this.audio?.close();
    const audio = new AudioContext(),
      analyser = audio.createAnalyser();
    this.audio = audio;
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.2;
    audio.createMediaStreamSource(stream).connect(analyser);
    const bins = new Float32Array(analyser.frequencyBinCount),
      wave = new Float32Array(analyser.fftSize),
      width = audio.sampleRate / analyser.fftSize,
      from = Math.floor(250 / width),
      to = Math.ceil(3400 / width);
    const voice = new Voice(),
      talking = new Sustained(6000),
      silent = new Sustained(20000);
    let lastShown = 0;
    this.listener = window.setInterval(() => {
      analyser.getFloatFrequencyData(bins);
      analyser.getFloatTimeDomainData(wave);
      let power = 0;
      for (let i = from; i <= to; i++) power += 10 ** (bins[i]! / 10);
      const level = 10 * Math.log10(power + 1e-12),
        now = performance.now();
      const peak = wave.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      const speech = talking.update(voice.update(level, now), now),
        quiet = silent.update(peak === 0, now);
      if (this.recording && speech !== null)
        window.assess.report("speech_detected", { seconds: speech });
      if (this.recording && quiet !== null)
        window.assess.report("microphone_silent", { seconds: quiet });
      if (now - lastShown < 200) return;
      lastShown = now;
      this.set({
        level: Math.max(0, Math.min(1, (level + 70) / 50)),
        talking: talking.showing,
        heard: this.snapshot.heard || peak > 0.02,
      });
    }, 100);
  }
}
const stop = (stream: MediaStream | null) =>
  stream?.getTracks().forEach((track) => {
    track.onended = null;
    track.stop();
  });
export const capture = new Capture();
