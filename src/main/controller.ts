import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { app, net, safeStorage, screen, type BrowserWindow } from "electron";
import type {
  AppState,
  AttemptView,
  Brief,
  Draft,
  EventDetails,
  EventType,
  FinishReason,
  MediaState,
  Phase,
  Result,
  SaveResult,
  SegmentMeta,
  SystemCheck,
} from "../shared/types";
import { Api, ApiError, type Fetch } from "./api";
import { PRODUCTION, type Launch } from "./links";
import { Lockdown } from "./lockdown";
import { blockedPrograms, virtualMachine } from "./programs";
import { Spool } from "./spool";
const HEARTBEAT = 10000;
const KEEP_UNSENT = 3 * 86400000;
const send: Fetch = (url, init) =>
  net.fetch(url, {
    ...init,
    body: init.body as BodyInit | undefined,
    // Never attach website cookies to app requests.
    credentials: "omit",
    cache: "no-store",
  });
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Try again.";
export class Controller {
  private phase: Phase = { name: "home", pendingUploads: 0 };
  private api: Api | null = null;
  private spool: Spool | null = null;
  private lockdown: Lockdown | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private media: MediaState = {
    camera: false,
    microphone: false,
    screen: false,
    faces: -1,
  };
  private missed = 0;
  private offlineSince = 0;
  private ended = false;
  private old = new Set<Spool>();
  private spoolRoot = path.join(app.getPath("userData"), "spool");
  private draftRoot = path.join(app.getPath("userData"), "drafts");
  constructor(private window: BrowserWindow) {}
  get inExam() {
    return this.phase.name === "exam";
  }
  get state(): AppState {
    const server = this.api?.server;
    return {
      phase:
        this.phase.name === "home"
          ? { ...this.phase, pendingUploads: this.unsent }
          : this.phase.name === "exam"
            ? {
                ...this.phase,
                view: {
                  ...this.phase.view,
                  // A window that restarts mid-attempt needs the time as it is
                  // now, not as it was when the attempt was opened.
                  serverNow: new Date(
                    Date.now() + (this.spool?.clockOffset || 0),
                  ).toISOString(),
                },
              }
            : this.phase,
      version: app.getVersion(),
      platform: process.platform,
      testServer: server && server !== PRODUCTION ? server : null,
    };
  }
  private get unsent() {
    return [...this.old].reduce((sum, s) => sum + s.state.pending, 0);
  }
  private tell(channel: string, value?: unknown) {
    if (!this.window.isDestroyed())
      this.window.webContents.send(channel, value);
  }
  private go(phase: Phase) {
    this.phase = phase;
    this.tell("state", this.state);
  }
  // Recordings left behind by a crash or an early exit finish uploading.
  async resumeUploads() {
    for (const name of await fs.readdir(this.spoolRoot).catch(() => [])) {
      const directory = path.join(this.spoolRoot, name);
      try {
        const saved = JSON.parse(
          await fs.readFile(path.join(directory, "session.json"), "utf8"),
        ) as { server: string; token: string; createdAt: number };
        if (Date.now() - saved.createdAt > KEEP_UNSENT)
          throw new Error("Too old");
        const { result: token } = await safeStorage.decryptStringAsync(
          Buffer.from(saved.token, "base64"),
        );
        const api = new Api(send, saved.server, token);
        const spool = new Spool(directory, api);
        this.old.add(spool);
        spool.onChange = () => {
          if (this.phase.name === "home") this.tell("state", this.state);
        };
        await spool.open();
        void this.settle(spool, api);
      } catch {
        await fs.rm(directory, { recursive: true, force: true });
      }
    }
  }
  private async settle(spool: Spool, api: Api) {
    await spool.drained();
    if (!spool.empty) return;
    await api.call("finish", {}).catch(() => {});
    await spool.close(true);
    this.old.delete(spool);
    if (this.phase.name === "home") this.tell("state", this.state);
  }
  async launch(link: Launch) {
    // A second link must not replace an attempt in progress.
    if (this.phase.name === "exam" || this.phase.name === "opening") return;
    this.go({ name: "opening" });
    const base = new Api(send, link.server);
    try {
      const reply = await base.call<Brief & { token: string }>("redeem", {
        ticket: link.ticket,
        installId: await this.installId(),
        platform: process.platform,
        appVersion: app.getVersion(),
        device: {
          osVersion: os.release().slice(0, 120),
          arch: process.arch,
          displays: screen.getAllDisplays().length,
          memoryGb: Math.round(os.totalmem() / 2 ** 30),
          virtualMachine: await virtualMachine(),
        },
      });
      const { token, ...brief } = reply;
      this.api = base.with(token);
      this.go({ name: "ready", brief });
    } catch (e) {
      this.api = null;
      this.go({ name: "home", error: message(e), pendingUploads: 0 });
    }
  }
  invalidLink() {
    if (this.phase.name !== "home") return;
    this.go({
      name: "home",
      pendingUploads: 0,
      error:
        "That link doesn’t belong to the Quant Club website, so it was not opened. Start from the assessment page on bitsquant.org.",
    });
  }
  home() {
    if (this.phase.name === "exam") return;
    this.api = null;
    this.go({ name: "home", pendingUploads: 0 });
  }
  practice(on: boolean) {
    if (on && this.phase.name === "home") this.go({ name: "practice" });
    if (!on && this.phase.name === "practice") this.home();
  }
  // A random label for this installation, used only to notice when an attempt
  // moves to another computer. It is not derived from the hardware.
  private async installId() {
    const file = path.join(app.getPath("userData"), "install-id");
    const saved = await fs.readFile(file, "utf8").catch(() => "");
    if (/^[0-9a-f-]{36}$/.test(saved)) return saved;
    const id = randomUUID();
    await fs.writeFile(file, id);
    return id;
  }
  async systemCheck(): Promise<SystemCheck> {
    const { powerMonitor } = await import("electron");
    const started = performance.now();
    const connection = await (
      this.api
        ? this.api.call("brief", undefined, 8000)
        : send(PRODUCTION, {
            method: "HEAD",
            headers: {},
            signal: AbortSignal.timeout(8000),
          })
    ).then(
      () => true,
      () => false,
    );
    const milliseconds = Math.round(performance.now() - started);
    return {
      displays: screen.getAllDisplays().length,
      blockedApps: await blockedPrograms(),
      connection: { ok: connection, milliseconds },
      onBattery: powerMonitor.isOnBatteryPower(),
    };
  }
  async start(declared: string[]): Promise<Result<null>> {
    if (this.phase.name !== "ready" || !this.api)
      return { ok: false, message: "Open the assessment from the website." };
    const { brief } = this.phase,
      policy = brief.assessment.proctoring,
      api = this.api;
    if (policy.singleDisplay && screen.getAllDisplays().length > 1)
      return {
        ok: false,
        message: "Disconnect your other displays, then try again.",
      };
    const running = (await blockedPrograms()).filter(
      (name) => !declared.includes(name),
    );
    if (running.length)
      return {
        ok: false,
        message: `Close ${running.join(", ")}, then try again.`,
      };
    let view: AttemptView;
    try {
      view = await api.call<AttemptView>("start", { consent: true });
    } catch (e) {
      return { ok: false, message: message(e) };
    }
    const directory = path.join(this.spoolRoot, randomUUID());
    this.spool = await new Spool(directory, api).open();
    if (await safeStorage.isAsyncEncryptionAvailable().catch(() => false))
      await fs.writeFile(
        path.join(directory, "session.json"),
        JSON.stringify({
          server: api.server,
          token: (await safeStorage.encryptStringAsync(api.token!)).toString(
            "base64",
          ),
          createdAt: Date.now(),
        }),
      );
    this.spool.clockOffset = Date.parse(view.serverNow) - Date.now();
    this.spool.onChange = (state) => this.tell("uploads", state);
    this.spool.onEventsSent = (reply) => {
      if (!reply.ended) return;
      this.end("violations");
      // Leaving can itself be the violation that ends a strict attempt.
      if (this.phase.name === "finished" && this.phase.reason === "left")
        this.go({ ...this.phase, reason: "violations" });
    };
    this.ended = false;
    this.missed = 0;
    this.offlineSince = 0;
    this.lockdown = new Lockdown(this.window, policy, {
      event: (type, details) => this.report(type, details),
      cover: (cover) => this.tell("cover", cover),
      leaveRequested: () => this.tell("leave-request"),
    });
    // Lock first: questions reach the window only once it covers the screen.
    this.lockdown.enter(declared);
    this.report("app_started", {
      displays: screen.getAllDisplays().length,
    });
    for (const name of declared) this.report("declared_app", { name });
    this.heartbeat = setInterval(() => void this.beat(), HEARTBEAT);
    this.go({
      name: "exam",
      brief,
      view,
      drafts: await this.readDrafts(view.attempt.id),
    });
    return { ok: true, value: null };
  }
  report(type: EventType, details?: EventDetails) {
    if (!this.spool) return;
    this.spool.addEvent(type, details);
    this.tell("notice", {
      type,
      name: details?.name ?? details?.keys,
    });
  }
  setMedia(state: MediaState) {
    this.media = state;
  }
  async segment(meta: SegmentMeta, bytes: ArrayBuffer) {
    if (!this.spool || !bytes.byteLength) return;
    try {
      await this.spool.add(meta, Buffer.from(bytes));
    } catch {
      // Usually a full disk.
      this.report("recording_failed", {
        seconds: Math.round(meta.durationMs / 1000),
      });
    }
  }
  private end(reason: FinishReason) {
    if (this.ended || this.phase.name !== "exam") return;
    this.ended = true;
    this.tell("ended", reason);
  }
  private online(reached: boolean) {
    if (reached) {
      if (this.missed > 1)
        this.report("network_restored", {
          seconds: Math.round((Date.now() - this.offlineSince) / 1000),
        });
      if (this.missed) this.spool?.retryNow();
      this.missed = 0;
      this.offlineSince = 0;
      this.tell("online", true);
      return;
    }
    this.missed++;
    if (this.missed === 1) this.offlineSince = Date.now();
    if (this.missed === 2) {
      this.report("network_lost");
      this.tell("online", false);
    }
  }
  private async beat() {
    if (!this.api || this.phase.name !== "exam") return;
    try {
      const reply = await this.api.call<{
        serverNow: string;
        deadline: string;
        active: boolean;
      }>(
        "heartbeat",
        {
          focused: this.lockdown?.focused ?? true,
          ...this.media,
          pendingUploads: this.spool?.state.pending || 0,
        },
        9000,
      );
      if (this.spool)
        this.spool.clockOffset = Date.parse(reply.serverNow) - Date.now();
      this.online(true);
      this.tell("sync", reply);
      if (!reply.active)
        this.end(
          new Date(reply.serverNow) >= new Date(reply.deadline)
            ? "time"
            : "closed",
        );
    } catch (e) {
      if (e instanceof ApiError && e.status) {
        this.online(true);
        // Opened elsewhere, disabled or signed out: this window is finished.
        if ([401, 403, 409].includes(e.status)) this.end("closed");
      } else this.online(false);
    }
  }
  private draftFile = (attempt: string) =>
    path.join(this.draftRoot, `${attempt}.json`);
  private readDrafts = (attempt: string) =>
    fs
      .readFile(this.draftFile(attempt), "utf8")
      .then((text) => JSON.parse(text) as Record<string, Draft>)
      .catch(() => ({}) as Record<string, Draft>);
  private draftWork: Promise<unknown> = Promise.resolve();
  private setDraft(attempt: string, question: string, draft: Draft | null) {
    this.draftWork = this.draftWork
      .then(async () => {
        const all = await this.readDrafts(attempt);
        if (!draft && !(question in all)) return;
        if (draft) all[question] = draft;
        else delete all[question];
        if (Object.keys(all).length) {
          await fs.mkdir(this.draftRoot, { recursive: true, mode: 0o700 });
          await fs.writeFile(this.draftFile(attempt), JSON.stringify(all));
        } else await fs.rm(this.draftFile(attempt), { force: true });
      })
      .catch(() => {});
    return this.draftWork;
  }
  keep(drafts: Record<string, Draft>) {
    if (this.phase.name !== "exam") return;
    for (const [question, draft] of Object.entries(drafts))
      void this.setDraft(this.phase.view.attempt.id, question, draft);
  }
  async save(input: {
    questionId: string;
    value: Draft["value"];
    marked: boolean;
    revision: number;
  }): Promise<SaveResult> {
    if (this.phase.name !== "exam" || !this.api)
      return { ok: false, status: 409, message: "The attempt has ended." };
    const api = this.api,
      attempt = this.phase.view.attempt.id;
    const save = (revision: number) =>
      api.call<{ revision: number }>("save", { ...input, revision });
    try {
      let saved: { revision: number };
      try {
        saved = await save(input.revision);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) throw e;
        // The earlier save may have worked with only its reply lost. This is the
        // attempt's one live window, so its text is the newest: save on top.
        const view = await api.call<AttemptView>("attempt");
        if (view.attempt.status !== "active") {
          this.end("closed");
          throw e;
        }
        const current = view.answers.find(
          (a) => a.question_id === input.questionId,
        );
        saved = await save(current?.revision || 0);
      }
      this.online(true);
      await this.setDraft(attempt, input.questionId, null);
      // Kept current so a restarted window shows the latest answers.
      const { view } = this.phase;
      this.phase.view = {
        ...view,
        answers: view.answers.map((a) =>
          a.question_id === input.questionId
            ? {
                ...a,
                value: input.value,
                marked: input.marked,
                revision: saved.revision,
              }
            : a,
        ),
      };
      return { ok: true, revision: saved.revision };
    } catch (e) {
      return {
        ok: false,
        status: e instanceof ApiError ? e.status : 0,
        message: message(e),
      };
    }
  }
  async submit(): Promise<Result<null>> {
    if (this.phase.name !== "exam" || !this.api)
      return { ok: false, message: "The attempt has already ended." };
    try {
      await this.api.call("submit", {});
      this.ended = true;
      this.report("submitted");
      return { ok: true, value: null };
    } catch (e) {
      return { ok: false, message: message(e) };
    }
  }
  // The renderer has stopped recording and handed over its last segments.
  async finish(reason: FinishReason) {
    if (this.phase.name !== "exam") return;
    const { view } = this.phase;
    if (reason === "left") this.report("left_app");
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.lockdown?.exit();
    this.lockdown = null;
    if (reason !== "left") await this.setDraftsCleared(view.attempt.id);
    const spool = this.spool,
      api = this.api;
    this.spool = null;
    this.go({ name: "finished", title: view.assessment.title, reason });
    if (!spool || !api) return;
    this.old.add(spool);
    spool.retryNow();
    this.tell("uploads", spool.state);
    void this.settle(spool, api).then(() =>
      this.tell("uploads", { pending: 0, total: 0, failing: false }),
    );
  }
  private async setDraftsCleared(attempt: string) {
    await this.draftWork;
    await fs.rm(this.draftFile(attempt), { force: true });
  }
  async rendererLost() {
    if (this.phase.name !== "exam") return;
    this.report("recording_failed", { reason: "The app window restarted" });
    await this.draftWork;
    this.phase.drafts = await this.readDrafts(this.phase.view.attempt.id);
  }
}
