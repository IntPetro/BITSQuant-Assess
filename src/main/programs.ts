import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
const run = promisify(execFile);
// Screen sharing, remote control, virtual camera and answer-overlay programs.
// Only programs with their own window are listed. Background helpers such as
// TeamViewer_Service run permanently on many computers and would block people
// who are not using them.
const blocked: [name: string, executables: string[]][] = [
  ["AnyDesk", ["anydesk"]],
  ["TeamViewer", ["teamviewer"]],
  ["RustDesk", ["rustdesk"]],
  ["Parsec", ["parsecd", "parsec"]],
  ["UltraViewer", ["ultraviewer_desktop", "ultraviewer"]],
  ["VNC Viewer", ["vncviewer", "vnc viewer"]],
  ["Discord", ["discord", "discordptb", "discordcanary"]],
  ["Zoom", ["zoom", "zoom.us"]],
  ["Microsoft Teams", ["ms-teams", "teams", "msteams", "microsoft teams"]],
  ["Skype", ["skype"]],
  ["Webex", ["webex", "ciscocollabhost", "webexmta"]],
  ["OBS Studio", ["obs64", "obs32", "obs"]],
  ["Streamlabs", ["streamlabs obs", "streamlabs desktop", "streamlabs"]],
  ["ManyCam", ["manycam"]],
  ["Snap Camera", ["snap camera"]],
  ["XSplit", ["xsplit.core", "xsplitvcam", "xsplitbroadcaster"]],
  ["Cluely", ["cluely"]],
  ["Interview Coder", ["interview coder", "interviewcoder", "interview-coder"]],
];
const lookup = new Map(
  blocked.flatMap(([name, list]) => list.map((exe) => [exe, name] as const)),
);
export function matchBlocked(processes: string[]) {
  const found = new Set<string>();
  for (const process of processes) {
    const name = process
      .split(/[\\/]/)
      .pop()!
      .trim()
      .toLowerCase()
      .replace(/\.(exe|appimage)$/, "");
    const match = lookup.get(name);
    if (match) found.add(match);
  }
  return [...found].sort();
}
export const parseTasklist = (csv: string) =>
  csv
    .split(/\r?\n/)
    .map((line) => /^"([^"]+)"/.exec(line)?.[1] || "")
    .filter(Boolean);
async function processes(): Promise<string[]> {
  if (process.platform === "win32") {
    const { stdout } = await run("tasklist.exe", ["/fo", "csv", "/nh"], {
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 8e6,
    });
    return parseTasklist(stdout);
  }
  const { stdout } = await run("ps", ["-axo", "comm="], {
    timeout: 10000,
    maxBuffer: 8e6,
  });
  return stdout.split("\n");
}
// Only matches from the list above ever leave this function. The rest of the
// member's running programs are nobody's business.
export const blockedPrograms = () =>
  processes().then(matchBlocked, () => [] as string[]);
export const isVirtual = (text: string) =>
  /vmware|virtualbox|qemu|kvm|bochs|parallels|virtual machine|hyper-v|xen/i.test(
    text,
  );
export async function virtualMachine() {
  try {
    if (process.platform === "win32") {
      const { stdout } = await run(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-CimInstance Win32_ComputerSystem | ForEach-Object { $_.Manufacturer + ' ' + $_.Model }",
        ],
        { windowsHide: true, timeout: 15000 },
      );
      return isVirtual(stdout);
    }
    if (process.platform === "darwin") {
      const { stdout } = await run("sysctl", ["-n", "kern.hv_vmm_present"], {
        timeout: 5000,
      });
      return stdout.trim() === "1";
    }
    const text = await Promise.all(
      ["sys_vendor", "product_name"].map((f) =>
        readFile(`/sys/class/dmi/id/${f}`, "utf8").catch(() => ""),
      ),
    );
    return isVirtual(text.join(" "));
  } catch {
    return false;
  }
}
