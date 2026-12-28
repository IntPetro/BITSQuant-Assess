import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Api, ApiError } from "./api";
import type { SegmentMeta, UploadState } from "../shared/types";
type Segment = SegmentMeta & { id: string; sequence: number; size: number };
export type SpoolEvent = {
  id: string;
  type: string;
  occurredAt: string;
  details: Record<string, string | number | boolean>;
};
const CONCURRENT = 2;
const json = (value: unknown) => JSON.stringify(value);
// A write that stops halfway must not leave a file that looks complete.
async function writeWhole(file: string, data: string | Buffer) {
  const partial = `${file}.partial`;
  await fs.writeFile(partial, data);
  await fs.rename(partial, file);
}
// Everything recorded goes to disk first and is removed only once the server
// has confirmed it, so a lost connection or a crash does not lose evidence.
export class Spool {
  private segments: Segment[] = [];
  private events: SpoolEvent[] = [];
  private sequence = { camera: 0, screen: 0 };
  private active = new Set<string>();
  private total = 0;
  private failures = 0;
  private stopped = false;
  private sendingEvents = false;
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<unknown> = Promise.resolve();
  // Difference between the server's clock and this computer's, so recordings
  // and events line up with the attempt even when the local clock is wrong.
  clockOffset = 0;
  onChange: (state: UploadState) => void = () => {};
  onEventsSent: (reply: { strikes: number; ended: boolean }) => void = () => {};
  constructor(
    readonly directory: string,
    private api: Api,
  ) {}
  async open() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const name of await fs.readdir(this.directory)) {
      const file = path.join(this.directory, name);
      if (name.endsWith(".partial")) await fs.rm(file, { force: true });
      if (name === "events.json")
        this.events = await fs
          .readFile(file, "utf8")
          .then(JSON.parse)
          .catch(() => []);
      if (!name.endsWith(".segment.json")) continue;
      const segment = await fs
        .readFile(file, "utf8")
        .then((text) => JSON.parse(text) as Segment)
        .catch(() => null);
      if (!segment) continue;
      this.segments.push(segment);
      this.sequence[segment.kind] = Math.max(
        this.sequence[segment.kind],
        segment.sequence + 1,
      );
    }
    this.segments.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    this.total = this.segments.length;
    this.pump();
    return this;
  }
  get state(): UploadState {
    return {
      pending: this.segments.length,
      total: this.total,
      failing: this.failures > 1,
    };
  }
  get empty() {
    return !this.segments.length && !this.events.length;
  }
  async add(meta: SegmentMeta, bytes: Buffer) {
    const segment: Segment = {
      ...meta,
      startedAt: this.serverTime(Date.parse(meta.startedAt)),
      durationMs: Math.round(meta.durationMs),
      id: randomUUID(),
      sequence: this.sequence[meta.kind]++,
      size: bytes.length,
    };
    // Bytes first: the description is what makes a segment count as present.
    await fs.writeFile(this.file(segment, "webm"), bytes);
    await writeWhole(this.file(segment, "segment.json"), json(segment));
    this.segments.push(segment);
    this.total++;
    this.changed();
    this.pump();
  }
  addEvent(type: string, details: SpoolEvent["details"] = {}) {
    this.events.push({
      id: randomUUID(),
      type,
      details,
      occurredAt: this.serverTime(Date.now()),
    });
    this.persistEvents();
    this.pump();
  }
  retryNow() {
    this.failures = 0;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pump();
  }
  // Resolves when everything is delivered. It never rejects or times out: the
  // caller decides how long to wait.
  async drained() {
    while (!this.stopped && !this.empty)
      await new Promise((resolve) => setTimeout(resolve, 250));
  }
  async close(remove: boolean) {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.writing;
    if (remove) await fs.rm(this.directory, { recursive: true, force: true });
  }
  private file = (segment: Segment, extension: string) =>
    path.join(this.directory, `${segment.id}.${extension}`);
  private serverTime = (local: number) =>
    new Date(local + this.clockOffset).toISOString();
  private changed = () => this.onChange(this.state);
  private persistEvents() {
    const text = json(this.events);
    this.writing = this.writing
      .then(() => writeWhole(path.join(this.directory, "events.json"), text))
      .catch(() => {});
  }
  private pump() {
    if (this.stopped || this.timer) return;
    void this.sendEvents();
    for (const segment of this.segments) {
      if (this.active.size >= CONCURRENT) break;
      if (this.active.has(segment.id)) continue;
      this.active.add(segment.id);
      void this.deliver(segment).finally(() => {
        this.active.delete(segment.id);
        this.pump();
      });
    }
  }
  private backOff() {
    this.failures++;
    this.changed();
    if (this.timer || this.stopped) return;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(this.failures, 5));
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.pump();
      },
      delay * (0.7 + Math.random() * 0.6),
    );
  }
  private async deliver(segment: Segment) {
    try {
      const target = await this.api.call<{
        stored: boolean;
        url: string;
        direct: boolean;
      }>("media", {
        id: segment.id,
        kind: segment.kind,
        sequence: segment.sequence,
        mime: segment.mime,
        size: segment.size,
        durationMs: segment.durationMs,
        startedAt: segment.startedAt,
      });
      if (!target.stored) {
        await this.api.upload(
          target.url,
          target.direct,
          await fs.readFile(this.file(segment, "webm")),
          segment.mime,
        );
        await this.api.call(`media/${segment.id}/complete`, {});
      }
      this.failures = 0;
    } catch (e) {
      // Permanent refusals are dropped; the server shows the missing time as a
      // gap. Everything else is tried again.
      const permanent =
        (e instanceof ApiError &&
          [400, 401, 403, 404, 413].includes(e.status)) ||
        (e as NodeJS.ErrnoException).code === "ENOENT";
      if (!permanent) return this.backOff();
    }
    this.segments = this.segments.filter((s) => s.id !== segment.id);
    await fs.rm(this.file(segment, "segment.json"), { force: true });
    await fs.rm(this.file(segment, "webm"), { force: true });
    this.changed();
  }
  private async sendEvents() {
    if (this.sendingEvents || !this.events.length) return;
    this.sendingEvents = true;
    const batch = this.events.slice(0, 50);
    let ok = true;
    try {
      const reply = await this.api.call<{ strikes: number; ended: boolean }>(
        "events",
        { events: batch },
      );
      this.onEventsSent(reply);
    } catch (e) {
      ok = e instanceof ApiError && [400, 401, 403, 404].includes(e.status);
      if (!ok) this.backOff();
    } finally {
      this.sendingEvents = false;
    }
    if (!ok) return;
    this.events = this.events.filter((e) => !batch.includes(e));
    this.persistEvents();
    if (this.events.length) void this.sendEvents();
  }
}
