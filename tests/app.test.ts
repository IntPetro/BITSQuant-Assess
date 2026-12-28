import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
vi.mock("electron", () => ({}));
import { findLink, parseLaunch } from "../src/main/links";
import { isVirtual, matchBlocked, parseTasklist } from "../src/main/programs";
import { blockedShortcut } from "../src/main/lockdown";
import { Api, ApiError, type Fetch } from "../src/main/api";
import { Spool } from "../src/main/spool";
import {
  answered,
  clock,
  isVirtualCamera,
  Sustained,
  turn,
  TURNED,
  Voice,
} from "../src/renderer/src/lib/rules";
const ticket = "a".repeat(43);
describe("launch links", () => {
  const link = (server?: string) =>
    `bitsquant://launch?ticket=${ticket}${server ? `&server=${encodeURIComponent(server)}` : ""}`;
  it("opens only the club website", () => {
    expect(parseLaunch(link("https://bitsquant.org"), false)).toEqual({
      ticket,
      server: "https://bitsquant.org",
    });
    expect(parseLaunch(link(), false)?.server).toBe("https://bitsquant.org");
    for (const bad of [
      "https://evil.example",
      "https://bitsquant.org.evil.example",
      "https://bitsquant.org@evil.example",
      "http://bitsquant.org",
      "https://bitsquant.org:8443",
      "javascript:alert(1)",
      "nonsense",
    ])
      expect(parseLaunch(link(bad), true), bad).toBeNull();
  });
  it("allows a local site only in development", () => {
    expect(parseLaunch(link("http://localhost:3000"), false)).toBeNull();
    expect(parseLaunch(link("http://localhost:3000"), true)?.server).toBe(
      "http://localhost:3000",
    );
  });
  it("rejects other links and malformed tickets", () => {
    for (const bad of [
      "bitsquant://other?ticket=" + ticket,
      "https://bitsquant.org/launch?ticket=" + ticket,
      "bitsquant://launch?ticket=short",
      "bitsquant://launch?ticket=" + "a".repeat(30) + "%0a--flag",
      "bitsquant://launch",
      "",
    ])
      expect(parseLaunch(bad, true), bad).toBeNull();
    // Browsers and shells may add a slash.
    expect(
      parseLaunch(`bitsquant://launch/?ticket=${ticket}`, false),
    ).not.toBeNull();
    expect(findLink(["app.exe", "--x", link()])).toBe(link());
  });
});
describe("programs", () => {
  it("finds blocked programs by exact name on every system", () => {
    expect(
      matchBlocked([
        "AnyDesk.exe",
        "/Applications/zoom.us.app/Contents/MacOS/zoom.us",
        "/usr/bin/obs",
        "Discord.exe",
      ]),
    ).toEqual(["AnyDesk", "Discord", "OBS Studio", "Zoom"]);
  });
  it("leaves look-alikes and background services alone", () => {
    expect(
      matchBlocked([
        "TeamViewer_Service.exe",
        "jobs",
        "obsidian",
        "zoominfo.exe",
        "Teamspeak",
        "",
      ]),
    ).toEqual([]);
  });
  it("reads tasklist output", () => {
    expect(
      parseTasklist(
        '"System","4","Services","0","144 K"\r\n"Zoom.exe","88","Console","1","9,144 K"\r\n',
      ),
    ).toEqual(["System", "Zoom.exe"]);
  });
  it("recognises virtual machines", () => {
    expect(isVirtual("VMware, Inc. VMware7,1")).toBe(true);
    expect(isVirtual("Dell Inc. XPS 13 9310")).toBe(false);
  });
});
describe("shortcuts", () => {
  const press = (key: string, mods = {}, mac = false) =>
    blockedShortcut(
      { key, control: false, meta: false, alt: false, shift: false, ...mods },
      mac,
    );
  it("uses Command on a Mac", () => {
    for (const key of ["p", "q", "w", "r", "h", "m", "Tab", " "])
      expect(press(key, { meta: true }, true), key).toBeTruthy();
    expect(press("p", { meta: true }, true)).toBe("Cmd+P");
    expect(press("i", { meta: true, alt: true }, true)).toBeTruthy();
    expect(press("F12", {}, true)).toBe("F12");
    for (const key of ["a", "c", "v", "x", "z", "Backspace", "ArrowLeft"])
      expect(press(key, { meta: true }, true), key).toBeNull();
    expect(press("a", {}, true)).toBeNull();
  });
  it("blocks ways out and allows typing", () => {
    expect(press("p", { control: true })).toBe("Ctrl+P");
    expect(press("F12")).toBe("F12");
    expect(press("F4", { alt: true })).toBeTruthy();
    expect(press("I", { control: true, shift: true })).toBeTruthy();
    for (const key of ["a", "c", "v", "x", "z", "Backspace", "ArrowLeft"])
      expect(press(key, { control: true }), key).toBeNull();
    for (const key of ["a", "Enter", "Tab", "Control", "é"])
      expect(press(key), key).toBeNull();
    // Right Alt is Ctrl+Alt on many keyboards and types ordinary symbols, but
    // no plain letter combined with Ctrl alone may slip through.
    expect(press("r", { control: true })).toBeTruthy();
  });
});
describe("sustained signals", () => {
  it("ignores short ones and reports the real length of long ones", () => {
    const s = new Sustained(3000, 60000);
    expect([0, 1000, 2000].map((t) => s.update(true, t + 1))).toEqual([
      null,
      null,
      null,
    ]);
    expect(s.showing).toBe(false);
    expect(s.update(false, 2500)).toBeNull();
    s.update(true, 10000);
    s.update(true, 14000);
    expect(s.showing).toBe(true);
    expect(s.update(false, 19000)).toBe(9);
    expect(s.showing).toBe(false);
    expect(s.update(false, 20000)).toBeNull();
  });
  it("reports a signal that never stops once a minute", () => {
    const s = new Sustained(3000, 60000);
    const seen = Array.from({ length: 151 }, (_, i) =>
      s.update(true, 1 + i * 1000),
    ).filter((v) => v !== null);
    expect(seen).toEqual([60, 60]);
  });
});
describe("face direction", () => {
  const p = (x: number, y: number) => ({ x, y });
  // Order: right eye, left eye, nose, mouth, right ear, left ear.
  it("separates facing the screen from turning away", () => {
    const ahead = [
      p(0.45, 0.4),
      p(0.55, 0.4),
      p(0.5, 0.45),
      p(0.5, 0.5),
      p(0.4, 0.42),
      p(0.6, 0.42),
    ];
    const down = ahead.map((q, i) => (i === 2 ? p(0.5, 0.6) : q));
    const side = ahead.map((q, i) => (i === 2 ? p(0.6, 0.45) : q));
    expect(turn(ahead)).toBeLessThan(0.1);
    expect(turn(down)).toBeLessThan(0.1);
    expect(turn(side)).toBeGreaterThan(TURNED);
  });
  it("does not flag the real photographs of people facing a camera", () => {
    // Points measured from sample photographs with the bundled model.
    const real = [
      [0.61, 0.23, 0.67, 0.26, 0.63, 0.3, 0.62, 0.34, 0.56, 0.21, 0.69, 0.27],
      [0.35, 0.32, 0.4, 0.35, 0.36, 0.37, 0.35, 0.41, 0.32, 0.31, 0.43, 0.38],
      [0.46, 0.4, 0.52, 0.39, 0.49, 0.45, 0.49, 0.49, 0.43, 0.41, 0.55, 0.4],
    ].map((v) =>
      Array.from({ length: 6 }, (_, i) => p(v[i * 2]!, v[i * 2 + 1]!)),
    );
    for (const points of real) expect(turn(points)).toBeLessThan(TURNED);
  });
});
describe("sound", () => {
  const run = (level: (i: number) => number, seconds: number) => {
    const voice = new Voice();
    let talking = false;
    for (let i = 0; i < seconds * 10; i++)
      talking = voice.update(level(i), i * 100);
    return talking;
  };
  it("hears talking over a quiet room", () => {
    const voice = new Voice();
    for (let i = 0; i < 100; i++) voice.update(-65, i * 100);
    let talking = false;
    for (let i = 100; i < 170; i++)
      talking = voice.update(i % 4 ? -35 : -60, i * 100);
    expect(talking).toBe(true);
  });
  it("gets used to a steady fan and ignores typing", () => {
    expect(run(() => -48, 60)).toBe(false);
    expect(run((i) => (i % 9 === 0 ? -35 : -65), 60)).toBe(false);
  });
});
it("formats time and answers", () => {
  expect(clock(59.9)).toBe("00:59");
  expect(clock(3725)).toBe("1:02:05");
  expect(clock(-4)).toBe("00:00");
  expect([0, "x", ["A"]].every(answered)).toBe(true);
  expect([null, undefined, "", []].some(answered)).toBe(false);
  expect(isVirtualCamera("OBS Virtual Camera")).toBe(true);
  expect(isVirtualCamera("Integrated Webcam (0bda:58f4)")).toBe(false);
});
describe("evidence queue", () => {
  const folders: string[] = [];
  afterEach(async () => {
    for (const f of folders.splice(0))
      await fs.rm(f, { recursive: true, force: true });
  });
  const folder = async () => {
    const f = await fs.mkdtemp(path.join(os.tmpdir(), "spool-"));
    folders.push(f);
    return f;
  };
  const reply = (status: number, value: unknown = {}) =>
    new Response(JSON.stringify(value), { status });
  const meta = {
    kind: "camera" as const,
    mime: "video/webm" as const,
    startedAt: "2026-12-24T10:00:00.000Z",
    durationMs: 30000.4,
  };
  it("uploads in order, corrects the clock and cleans up", async () => {
    const calls: { url: string; body?: string; auth?: string }[] = [];
    const send: Fetch = async (url, init) => {
      calls.push({
        url,
        body: typeof init.body === "string" ? init.body : undefined,
        auth: init.headers.Authorization,
      });
      return url.endsWith("/media")
        ? reply(200, {
            stored: false,
            url: "https://bucket.test/x",
            direct: true,
          })
        : reply(200, { strikes: 0, ended: false });
    };
    const spool = await new Spool(
      await folder(),
      new Api(send, "https://site.test", "secret-token"),
    ).open();
    spool.clockOffset = 60000;
    await spool.add(meta, Buffer.from("abc"));
    spool.addEvent("focus_lost", { seconds: 2 });
    await spool.drained();
    const sent = JSON.parse(calls.find((c) => c.url.endsWith("/media"))!.body!);
    expect(sent).toMatchObject({
      sequence: 0,
      size: 3,
      durationMs: 30000,
      startedAt: "2026-12-24T10:01:00.000Z",
    });
    // The member's token never goes to the storage provider.
    expect(calls.find((c) => c.url.includes("bucket"))!.auth).toBeUndefined();
    expect(calls.some((c) => c.url.endsWith("/complete"))).toBe(true);
    await spool.close(false);
    expect(
      (await fs.readdir(spool.directory)).filter((n) => n !== "events.json"),
    ).toEqual([]);
  });
  it("keeps everything while offline and sends it after a restart", async () => {
    const directory = await folder();
    let online = false;
    const seen: string[] = [];
    const send: Fetch = async (url, init) => {
      if (!online) throw new Error("offline");
      seen.push(
        url.replace("https://site.test/api/secure/", "") +
          (url.endsWith("events")
            ? JSON.parse(init.body as string).events.length
            : ""),
      );
      return url.endsWith("/media")
        ? reply(200, { stored: true })
        : reply(200, { strikes: 0, ended: false });
    };
    const api = new Api(send, "https://site.test", "t");
    const first = await new Spool(directory, api).open();
    await first.add(meta, Buffer.from("one"));
    await first.add(meta, Buffer.from("two"));
    first.addEvent("network_lost");
    await new Promise((r) => setTimeout(r, 50));
    expect(first.state.pending).toBe(2);
    await first.close(false);
    online = true;
    const second = await new Spool(directory, api).open();
    await second.drained();
    expect(seen.filter((s) => s === "media")).toHaveLength(2);
    expect(seen).toContain("events1");
    // Numbering continues, so a new clip cannot collide with an old one.
    await second.add(meta, Buffer.from("three"));
    await second.drained();
    await second.close(true);
    await expect(fs.access(directory)).rejects.toThrow();
  });
  it("gives up only on permanent refusals", async () => {
    let tries = 0;
    const spool = await new Spool(
      await folder(),
      new Api(
        async () => (tries++, reply(413, { error: "limit" })),
        "https://site.test",
        "t",
      ),
    ).open();
    await spool.add(meta, Buffer.from("x"));
    await spool.drained();
    expect(tries).toBe(1);
  });
  it("treats server faults as temporary and explains refusals", async () => {
    const api = (response: Response) =>
      new Api(async () => response, "https://site.test", "t");
    await expect(
      api(new Response("<html>", { status: 502 })).call("x"),
    ).rejects.toMatchObject({ status: 0 });
    await expect(api(reply(409, { error: "Ended" })).call("x")).rejects.toEqual(
      new ApiError(409, "Ended"),
    );
  });
});
