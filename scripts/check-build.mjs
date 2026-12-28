// Checks the packaged app in dist/ before it is published: the program is
// really inside it, and it opens a window. Run it after `npm run dist:…`.
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
const asar = createRequire(import.meta.url)("@electron/asar");
const dist = path.resolve(process.argv[2] || "dist"),
  { platform } = process;
const app = {
  darwin: ["mac-universal", "BITSQuant Assess.app/Contents"],
  win32: ["win-unpacked", ""],
  linux: ["linux-unpacked", ""],
}[platform];
const root = path.join(dist, ...app);
const resources = path.join(
  root,
  platform === "darwin" ? "Resources" : "resources",
);
const program = path.join(
  root,
  {
    darwin: "MacOS/BITSQuant Assess",
    win32: "BITSQuant Assess.exe",
    linux: "bitsquant-assess",
  }[platform],
);
function fail(message) {
  console.error(`Build check failed: ${message}`);
  process.exit(1);
}
if (!existsSync(program)) fail(`${program} is missing`);
const files = asar
  .listPackage(path.join(resources, "app.asar"), { isPack: false })
  .map((f) => f.replaceAll("\\", "/"));
const built = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => path.join(f.parentPath, f.name).replaceAll("\\", "/"));
const missing = built("out").filter((f) => !files.includes(`/${f}`));
if (missing.length || !files.includes("/package.json"))
  fail(`${missing.length || 1} files are missing, such as ${missing[0]}`);
console.log(`Contents: all ${files.length} entries present`);
if (platform === "darwin") {
  const bundle = path.dirname(root);
  execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], {
    stdio: "inherit",
  });
  console.log("Signature: valid");
}
// The Linux runner has no screen.
if (platform === "linux" && !process.env.DISPLAY) process.exit(0);
// A renderer process only exists once our own code has opened its window.
function windowOpen() {
  const list =
    platform === "win32"
      ? execFileSync("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-CimInstance Win32_Process -Filter \"Name='BITSQuant Assess.exe'\" | ForEach-Object { $_.CommandLine }",
        ])
      : execFileSync("ps", ["-axww", "-o", "command="], { maxBuffer: 1e8 });
  return list
    .toString()
    .split("\n")
    .some((l) => l.includes("--type=renderer") && /bitsquant.assess/i.test(l));
}
// Chromium's sandbox refuses to run as root, as in some containers.
const child = spawn(program, process.getuid?.() === 0 ? ["--no-sandbox"] : [], {
  stdio: "inherit",
});
let ended = false;
child.on("error", (e) => fail(e.message));
child.on("exit", () => (ended = true));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let opened = 0;
for (let i = 0; i < 45 && opened < 3 && !ended; i++) {
  await wait(2000);
  opened = windowOpen() ? opened + 1 : 0;
}
const closedEarly = ended;
child.kill();
if (closedEarly) fail("the app closed by itself");
if (opened < 3) fail("the app did not open its window");
console.log("Launch: window opened and stayed open");
process.exit(0);
