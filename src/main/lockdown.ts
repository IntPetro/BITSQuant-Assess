import {
  globalShortcut,
  powerMonitor,
  powerSaveBlocker,
  screen,
  type BrowserWindow,
  type Input,
} from "electron";
import type { Cover, EventDetails, EventType, Policy } from "../shared/types";
import { blockedPrograms } from "./programs";
type Hooks = {
  event: (type: EventType, details?: EventDetails) => void;
  cover: (cover: Cover) => void;
  leaveRequested: () => void;
};
// Brief flickers while the system settles into kiosk mode are not violations.
const FLICKER = 700;
// Several in a row are someone switching back and forth quickly.
const FLICKER_LIMIT = 3;
const FLICKER_WINDOW = 15000;
const LONG_ABSENCE = 60000;
const PROGRAM_SCAN = 15000;
const CLOCK_TOLERANCE = 30000;
const system = process.platform === "darwin" ? "meta" : "control";
// Combinations worth stopping inside the window. What the operating system
// handles first (Alt+Tab, the Windows key) cannot be stopped from an ordinary
// program, so leaving is detected, covered and recorded instead.
export function blockedShortcut(
  input: Pick<Input, "key" | "control" | "meta" | "alt" | "shift">,
) {
  const key = input.key.toLowerCase();
  const main = system === "meta" ? input.meta : input.control;
  const label = [
    input.control && "Ctrl",
    input.meta && (process.platform === "darwin" ? "Cmd" : "Win"),
    input.alt && "Alt",
    input.shift && "Shift",
    key.length === 1 ? key.toUpperCase() : input.key,
  ]
    .filter(Boolean)
    .join("+");
  if (/^f([1-9]|1[0-2])$/.test(key) || key === "printscreen") return label;
  if (input.alt && ["f4", "tab", "escape", " "].includes(key)) return label;
  // Editing keys stay available. Copy and paste are handled in the page.
  const editing = ["a", "c", "v", "x", "z", "y", "backspace", "delete"];
  if (main && !input.alt && editing.includes(key)) return null;
  if (
    (main || input.meta) &&
    !["control", "meta", "shift", "alt"].includes(key) &&
    !key.startsWith("arrow") &&
    !["home", "end"].includes(key)
  )
    return label;
  return null;
}
export class Lockdown {
  private active = false;
  private awaySince = 0;
  private refocus: NodeJS.Timeout | null = null;
  private timers: NodeJS.Timeout[] = [];
  private blocker = -1;
  private seenPrograms = new Set<string>();
  private cleanup: (() => void)[] = [];
  private suspended = 0;
  private lastShortcut = 0;
  private flickers: number[] = [];
  constructor(
    private window: BrowserWindow,
    private policy: Policy,
    private hooks: Hooks,
  ) {}
  get focused() {
    return !this.awaySince;
  }
  enter(declared: string[]) {
    if (this.active) return;
    this.active = true;
    this.seenPrograms = new Set(declared);
    const { window } = this;
    window.setKiosk(true);
    window.setAlwaysOnTop(true, "screen-saver");
    window.setMinimizable(false);
    // Hides the window from other capture tools. Our own recording would be
    // blank too, so this is only possible when the screen is not recorded.
    window.setContentProtection(!this.policy.screen);
    window.moveTop();
    window.focus();
    this.blocker = powerSaveBlocker.start("prevent-display-sleep");
    const on = <T extends { on: unknown; off: unknown }>(
      target: T,
      name: string,
      fn: (...args: never[]) => void,
    ) => {
      const emitter = target as unknown as NodeJS.EventEmitter;
      emitter.on(name, fn as (...args: unknown[]) => void);
      this.cleanup.push(() => {
        emitter.off(name, fn as (...args: unknown[]) => void);
      });
    };
    on(window, "blur", () => this.left());
    on(window, "focus", () => this.returned());
    on(window, "minimize", () => {
      this.hooks.event("fullscreen_exit");
      window.restore();
      window.setKiosk(true);
    });
    on(window, "leave-full-screen", () => {
      if (!this.active) return;
      this.hooks.event("fullscreen_exit");
      window.setKiosk(true);
    });
    on(window, "close", (event: Electron.Event) => {
      event.preventDefault();
      this.hooks.leaveRequested();
    });
    on(
      window.webContents,
      "before-input-event",
      (event: Electron.Event, input: Input) => {
        const label = blockedShortcut(input);
        if (!label) return;
        event.preventDefault();
        // PrintScreen reports only its release on some systems.
        const print = input.key.toLowerCase() === "printscreen";
        if (input.type === (print ? "keyUp" : "keyDown") && !input.isAutoRepeat)
          this.shortcut(label);
      },
    );
    on(screen, "display-added", () => this.displays(true));
    on(screen, "display-removed", () => {
      this.hooks.event("display_removed");
      this.displays(false);
    });
    on(powerMonitor, "lock-screen", () => this.hooks.event("screen_locked"));
    on(powerMonitor, "suspend", () => {
      this.suspended = Date.now();
    });
    on(powerMonitor, "resume", () => {
      if (this.suspended)
        this.hooks.event("system_suspended", {
          seconds: Math.round((Date.now() - this.suspended) / 1000),
        });
      this.suspended = Date.now();
    });
    for (const keys of ["PrintScreen", "Alt+Tab", "Super+D", "Super+Tab"])
      try {
        globalShortcut.register(keys, () => this.shortcut(keys));
      } catch {
        // Reserved by the system. Focus tracking covers it.
      }
    const scan = async () => {
      const running = await blockedPrograms();
      if (!this.active) return;
      for (const name of running)
        if (!this.seenPrograms.has(name)) {
          this.seenPrograms.add(name);
          this.hooks.event("blocked_app", { name });
        }
    };
    this.timers.push(setInterval(scan, PROGRAM_SCAN));
    let wall = Date.now(),
      steady = performance.now();
    this.timers.push(
      setInterval(() => {
        const drift = Date.now() - wall - (performance.now() - steady);
        // Sleep can pause one clock and not the other.
        if (
          Math.abs(drift) > CLOCK_TOLERANCE &&
          Date.now() - this.suspended > 60000
        )
          this.hooks.event("clock_changed", {
            seconds: Math.round(drift / 1000),
          });
        wall = Date.now();
        steady = performance.now();
      }, 10000),
    );
    this.displays(false);
    if (!window.isFocused()) this.left();
  }
  exit() {
    if (!this.active) return;
    this.returned();
    this.active = false;
    for (const timer of this.timers) clearInterval(timer);
    for (const undo of this.cleanup) undo();
    this.timers = [];
    this.cleanup = [];
    globalShortcut.unregisterAll();
    if (this.blocker >= 0) powerSaveBlocker.stop(this.blocker);
    this.window.setAlwaysOnTop(false);
    this.window.setKiosk(false);
    this.window.setMinimizable(true);
    this.window.setContentProtection(false);
    this.hooks.cover(null);
  }
  private shortcut(keys: string) {
    // One event per burst, however many times the keys are pressed.
    if (Date.now() - this.lastShortcut > 3000)
      this.hooks.event("shortcut_blocked", { keys });
    this.lastShortcut = Date.now();
  }
  private left() {
    if (!this.active || this.awaySince) return;
    this.awaySince = Date.now();
    this.hooks.cover("focus");
    this.refocus = setInterval(() => {
      if (this.window.isFocused()) return this.returned();
      this.window.moveTop();
      this.window.focus();
      if (Date.now() - this.awaySince >= LONG_ABSENCE) {
        this.hooks.event("focus_lost", { seconds: LONG_ABSENCE / 1000 });
        this.awaySince = Date.now();
      }
    }, 500);
  }
  private returned() {
    if (this.refocus) clearInterval(this.refocus);
    this.refocus = null;
    if (!this.awaySince) return;
    const away = Date.now() - this.awaySince;
    this.awaySince = 0;
    if (away > FLICKER)
      this.hooks.event("focus_lost", {
        seconds: Math.max(1, Math.round(away / 1000)),
      });
    else {
      const now = Date.now();
      this.flickers = this.flickers.filter((at) => now - at < FLICKER_WINDOW);
      this.flickers.push(now);
      if (this.flickers.length >= FLICKER_LIMIT) {
        this.hooks.event("focus_lost", { count: this.flickers.length });
        this.flickers = [];
      }
    }
    this.recover();
  }
  private displays(added: boolean) {
    const count = screen.getAllDisplays().length;
    if (added && count > 1) this.hooks.event("display_added", { count });
    this.recover();
  }
  private recover() {
    if (this.awaySince) return;
    this.hooks.cover(
      this.policy.singleDisplay && screen.getAllDisplays().length > 1
        ? "display"
        : null,
    );
  }
}
