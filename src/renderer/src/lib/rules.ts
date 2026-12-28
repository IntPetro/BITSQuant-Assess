// Decides when a passing signal has lasted long enough to be worth recording.
// Pure functions of time, so the thresholds can be tested without a camera.
export class Sustained {
  private since = 0;
  private raised = false;
  constructor(
    private after: number,
    private repeat = 60000,
  ) {}
  /** Seconds to report, or null. */
  update(on: boolean, now: number): number | null {
    if (on) {
      this.since ||= now;
      if (now - this.since >= this.after) this.raised = true;
      if (now - this.since < this.repeat) return null;
      return this.take(now, now);
    }
    if (!this.since) return null;
    return this.raised ? this.take(now, 0) : this.take(now, 0, false);
  }
  get showing() {
    return this.raised;
  }
  private take(now: number, next: number, report = true) {
    const seconds = Math.max(1, Math.round((now - this.since) / 1000));
    this.since = next;
    if (!next) this.raised = false;
    return report ? seconds : null;
  }
}
export type Point = { x: number; y: number };
// Sideways head turn from the detector's points: right eye, left eye, nose tip,
// mouth, right ear, left ear. 0 is straight ahead, about 1 is a full profile.
// Looking down is ignored on purpose, because people work on paper.
export function turn(points: Point[]) {
  const [, , nose, , right, left] = points;
  if (!nose || !right || !left) return 0;
  const width = Math.hypot(left.x - right.x, left.y - right.y);
  if (width < 1e-4) return 1;
  // Measured along the ear line, so a tilted head does not count as a turn.
  const along =
    ((nose.x - (left.x + right.x) / 2) * (left.x - right.x) +
      (nose.y - (left.y + right.y) / 2) * (left.y - right.y)) /
    width ** 2;
  return Math.abs(along) * 2;
}
export const TURNED = 0.95;
// Follows the room's own noise level, so a fan or an air conditioner is not
// reported as talking.
export class Voice {
  private floor = -60;
  private recent: { at: number; loud: boolean }[] = [];
  update(level: number, now: number) {
    this.floor =
      level < this.floor
        ? this.floor + (level - this.floor) * 0.3
        : Math.min(-25, this.floor + 0.03);
    const loud = level > this.floor + 14 && level > -52;
    this.recent.push({ at: now, loud });
    while (this.recent[0] && now - this.recent[0].at > 6000)
      this.recent.shift();
    return this.talking;
  }
  get talking() {
    return (
      this.recent.length > 20 &&
      this.recent.filter((r) => r.loud).length / this.recent.length > 0.45
    );
  }
}
export const isVirtualCamera = (label: string) =>
  /\bobs\b|virtual|manycam|snap camera|xsplit|mmhmm/i.test(label);
export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds)),
    h = Math.floor(s / 3600),
    pad = (n: number) => String(n).padStart(2, "0");
  return `${h ? `${h}:` : ""}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
export const answered = (value: unknown) =>
  value !== null &&
  value !== undefined &&
  value !== "" &&
  (!Array.isArray(value) || value.length > 0);
