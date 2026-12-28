import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  Menu,
  net,
  protocol,
  session,
  shell,
  systemPreferences,
} from "electron";
import type {
  Draft,
  EventDetails,
  EventType,
  FinishReason,
  MediaState,
  Permission,
  SegmentMeta,
} from "../shared/types";
import { Controller } from "./controller";
import { findLink, parseLaunch, PRODUCTION } from "./links";
const development = !app.isPackaged;
// Development builds may talk to a local copy of the website. Released builds
// need this to be switched on deliberately, and show a banner when they do.
const allowLocal =
  development || process.env.BITSQUANT_ASSESS_ALLOW_LOCAL === "1";
let window: BrowserWindow | null = null;
let controller: Controller | null = null;
let waiting: string | null = findLink(process.argv);
// A released app has no reason to be started with a debugger attached.
if (
  !development &&
  process.argv.some((a) => /^--(inspect|remote-debugging)/.test(a))
)
  app.exit(1);
if (!app.requestSingleInstanceLock()) app.exit(0);
// The interface is served from its own origin instead of file://, which keeps
// the content policy strict and lets the bundled face model load normally.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
// The face check draws through WebGL. On computers without a usable graphics
// driver this lets it run in software instead of not at all.
app.commandLine.appendSwitch("enable-unsafe-swiftshader");
app.setAppUserModelId("org.bitsquant.assess");
if (development && process.argv[1])
  app.setAsDefaultProtocolClient("bitsquant", process.execPath, [
    path.resolve(process.argv[1]),
  ]);
else app.setAsDefaultProtocolClient("bitsquant");
function open(link: string) {
  if (!controller || !window) {
    waiting = link;
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  const launch = parseLaunch(link, allowLocal);
  if (launch) void controller.launch(launch);
  else controller.invalidLink();
}
app.on("open-url", (event, link) => {
  event.preventDefault();
  open(link);
});
app.on("second-instance", (_event, args) => {
  const link = findLink(args);
  if (link) open(link);
  else window?.focus();
});
app.on("window-all-closed", () => app.quit());
// Nothing in this app opens a page, a popup or an embedded view.
app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
});
function permission(kind: "camera" | "microphone" | "screen"): Permission {
  if (process.platform === "linux") return "granted";
  if (process.platform === "win32" && kind === "screen") return "granted";
  const status = systemPreferences.getMediaAccessStatus(kind);
  if (status === "granted") return "granted";
  return status === "denied" || status === "restricted" ? "denied" : "ask";
}
const settingsPages: Record<string, Record<string, string>> = {
  darwin: {
    camera:
      "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
    microphone:
      "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
    screen:
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  },
  win32: {
    camera: "ms-settings:privacy-webcam",
    microphone: "ms-settings:privacy-microphone",
  },
};
function handlers(c: Controller) {
  // Only our own page may talk to the main process.
  const own = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    event.senderFrame === window?.webContents.mainFrame;
  const handle = <A extends unknown[]>(
    name: string,
    fn: (...args: A) => unknown,
  ) =>
    ipcMain.handle(name, (event, ...args) => {
      if (!own(event)) throw new Error("Refused");
      return fn(...(args as A));
    });
  const on = <A extends unknown[]>(name: string, fn: (...args: A) => void) =>
    ipcMain.on(name, (event, ...args) => {
      if (own(event)) fn(...(args as A));
    });
  handle("state", () => c.state);
  handle("system-check", () => c.systemCheck());
  handle("permissions", () => ({
    camera: permission("camera"),
    microphone: permission("microphone"),
    screen: permission("screen"),
  }));
  handle("request-permission", async (kind: "camera" | "microphone") => {
    if (process.platform === "darwin" && permission(kind) === "ask")
      await systemPreferences.askForMediaAccess(kind);
    return permission(kind);
  });
  handle("start", (declared: string[]) => c.start(declared));
  handle("save", (input: Parameters<Controller["save"]>[0]) => c.save(input));
  handle("submit", () => c.submit());
  handle("segment", (meta: SegmentMeta, bytes: ArrayBuffer) =>
    c.segment(meta, bytes),
  );
  on("practice", (value: boolean) => c.practice(value));
  on("finish", (reason: FinishReason) => void c.finish(reason));
  on("report", (type: EventType, details?: EventDetails) =>
    c.report(type, details),
  );
  on("media", (state: MediaState) => c.setMedia(state));
  on("keep", (drafts: Record<string, Draft>) => c.keep(drafts));
  on("home", () => c.home());
  on("quit", () => {
    if (!c.inExam) app.quit();
  });
  on(
    "website",
    () => void shell.openExternal(`${PRODUCTION}/dashboard/assessments`),
  );
  on("permission-settings", (kind: string) => {
    const page = settingsPages[process.platform]?.[kind];
    if (page) void shell.openExternal(page);
  });
  on("relaunch", () => {
    if (c.inExam) return;
    app.relaunch();
    app.exit(0);
  });
}
async function create() {
  Menu.setApplicationMenu(
    process.platform === "darwin"
      ? Menu.buildFromTemplate([
          { role: "appMenu" },
          // Without an Edit menu, macOS text fields lose undo and select all.
          { role: "editMenu" },
        ])
      : null,
  );
  const root = path.join(import.meta.dirname, "../renderer");
  protocol.handle("app", (request) => {
    const file = path.normalize(
      path.join(root, decodeURIComponent(new URL(request.url).pathname)),
    );
    if (!file.startsWith(root + path.sep))
      return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_contents, name, done) =>
    done(["media", "display-capture"].includes(name)),
  );
  ses.setPermissionCheckHandler((_contents, name) => name === "media");
  ses.setDisplayMediaRequestHandler(async (_request, done) => {
    const sources = await desktopCapturer
      .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
      .catch(() => []);
    // Members cannot swap in a harmless window: it is always the whole screen.
    if (sources[0]) done({ video: sources[0] });
    else done({});
  });
  window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 940,
    minHeight: 640,
    show: false,
    backgroundColor: "#080d16",
    title: "BITSQuant Assess",
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: development,
      spellcheck: false,
      // Timers and recording must keep their pace while the window is covered.
      backgroundThrottling: false,
    },
  });
  controller = new Controller(window);
  handlers(controller);
  window.once("ready-to-show", () => window?.show());
  window.webContents.on("render-process-gone", async () => {
    await controller?.rendererLost();
    window?.reload();
  });
  window.on("closed", () => {
    window = null;
    controller = null;
  });
  if (development && process.env.ELECTRON_RENDERER_URL)
    await window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await window.loadURL("app://assess/index.html");
  await controller?.resumeUploads();
  if (waiting) {
    const link = waiting;
    waiting = null;
    open(link);
  }
}
void app.whenReady().then(create);
