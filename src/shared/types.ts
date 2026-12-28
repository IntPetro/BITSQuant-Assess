export type MediaKind = "camera" | "screen";
export type Policy = {
  camera: boolean;
  microphone: boolean;
  screen: boolean;
  faceChecks: boolean;
  singleDisplay: boolean;
  strikeLimit: number;
};
export type Brief = {
  member: { name: string };
  serverNow: string;
  retentionDays: number;
  assessment: {
    id: string;
    title: string;
    description: string;
    instructions: string;
    resources: string;
    startsAt: string;
    endsAt: string;
    durationMinutes: number;
    questions: number;
    marks: number;
    attemptNumber: number;
    attemptLimit: number;
    resuming: boolean;
    proctoring: Policy;
  };
};
export type Question = {
  id: string;
  type: "single" | "multiple" | "numerical" | "short" | "long";
  prompt: string;
  topic: string;
  marks: string;
  negative_marks: string;
  grading_policy?: "exact" | "partial";
  manual_grading?: boolean;
  absolute_tolerance?: number;
  relative_tolerance?: number;
  options: { id: string; label: string }[];
};
export type Value = string | number | string[] | null;
export type Draft = { value: Value; marked: boolean };
export type AttemptView = {
  attempt: {
    id: string;
    status: string;
    number: number;
    deadline: string;
    startedAt: string;
  };
  assessment: {
    id: string;
    title: string;
    instructions: string;
    resources: string;
  };
  serverNow: string;
  maxMarks: number;
  questions: Question[];
  answers: {
    question_id: string;
    value: Value;
    marked: boolean;
    revision: number;
  }[];
};
export type EventType =
  | "app_started"
  | "network_lost"
  | "network_restored"
  | "camera_restored"
  | "microphone_restored"
  | "screen_restored"
  | "display_removed"
  | "submitted"
  | "shortcut_blocked"
  | "clipboard_blocked"
  | "declared_app"
  | "face_missing"
  | "face_check_off"
  | "looking_away"
  | "camera_covered"
  | "speech_detected"
  | "microphone_silent"
  | "system_suspended"
  | "clock_changed"
  | "recording_failed"
  | "left_app"
  | "focus_lost"
  | "fullscreen_exit"
  | "display_added"
  | "screen_locked"
  | "blocked_app"
  | "virtual_camera"
  | "multiple_faces"
  | "camera_lost"
  | "microphone_lost"
  | "screen_lost";
export type EventDetails = Record<string, string | number | boolean>;

export type Phase =
  | { name: "home"; error?: string; pendingUploads: number }
  | { name: "opening" }
  | { name: "ready"; brief: Brief }
  | { name: "practice" }
  | {
      name: "exam";
      brief: Brief;
      view: AttemptView;
      drafts: Record<string, Draft>;
    }
  | { name: "finished"; title: string; reason: FinishReason };
export type FinishReason =
  "submitted" | "time" | "violations" | "closed" | "left";
export type AppState = {
  phase: Phase;
  version: string;
  platform: string;
  // Shown on screen whenever the app is not talking to the live website.
  testServer: string | null;
};
// Reasons the questions are hidden while the app is locked down.
export type Cover = "focus" | "display" | null;
export type SystemCheck = {
  displays: number;
  blockedApps: string[];
  connection: { ok: boolean; milliseconds: number };
  onBattery: boolean;
};
export type Permission = "granted" | "denied" | "ask";
export type Permissions = Record<
  "camera" | "microphone" | "screen",
  Permission
>;
export type SegmentMeta = {
  kind: MediaKind;
  mime: "video/webm" | "audio/webm";
  startedAt: string;
  durationMs: number;
};
export type MediaState = {
  camera: boolean;
  microphone: boolean;
  screen: boolean;
  faces: number;
};
export type UploadState = { pending: number; total: number; failing: boolean };
export type SaveResult =
  | { ok: true; revision: number }
  | { ok: false; status: number; message: string };
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };
export type TimeSync = { serverNow: string; deadline: string };

export type Bridge = {
  getState(): Promise<AppState>;
  onState(fn: (state: AppState) => void): () => void;
  onCover(fn: (cover: Cover) => void): () => void;
  onUploads(fn: (state: UploadState) => void): () => void;
  onSync(fn: (sync: TimeSync) => void): () => void;
  onOnline(fn: (online: boolean) => void): () => void;
  onNotice(
    fn: (notice: { type: EventType; name?: string }) => void,
  ): () => void;
  onLeaveRequest(fn: () => void): () => void;
  onEnded(fn: (reason: FinishReason) => void): () => void;
  openWebsite(): void;
  practice(on: boolean): void;
  systemCheck(): Promise<SystemCheck>;
  permissions(): Promise<Permissions>;
  requestPermission(kind: "camera" | "microphone"): Promise<Permission>;
  openPermissionSettings(kind: "camera" | "microphone" | "screen"): void;
  relaunch(): void;
  start(declared: string[]): Promise<Result<null>>;
  save(input: {
    questionId: string;
    value: Value;
    marked: boolean;
    revision: number;
  }): Promise<SaveResult>;
  /** Writes answers that could not be sent to disk, in case the app dies. */
  keep(drafts: Record<string, Draft>): void;
  submit(): Promise<Result<null>>;
  finish(reason: FinishReason): void;
  report(type: EventType, details?: EventDetails): void;
  media(state: MediaState): void;
  segment(meta: SegmentMeta, bytes: ArrayBuffer): Promise<void>;
  home(): void;
  quit(): void;
};
