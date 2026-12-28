import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Brief,
  Permissions,
  Policy,
  SystemCheck,
} from "../../../shared/types";
import { capture } from "../lib/capture";
import { clock } from "../lib/rules";
import { DIGITS, Mark } from "../components/mark";
import { CameraView, Meter, useCapture } from "../components/ui";
type Check = {
  id: string;
  title: string;
  state: "wait" | "pass" | "fail";
  text: string;
  action?: { label: string; run: () => void };
};
const everything: Policy = {
  camera: true,
  microphone: true,
  screen: true,
  faceChecks: true,
  singleDisplay: true,
  strikeLimit: 0,
};
// Used for a real assessment and, without a brief, for a practice run.
export function Setup({
  brief,
  platform,
}: {
  brief: Brief | null;
  platform: string;
}) {
  const policy = brief?.assessment.proctoring || everything;
  const live = useCapture();
  const [system, setSystem] = useState<SystemCheck | null>(null),
    [allowed, setAllowed] = useState<Permissions | null>(null),
    [declared, setDeclared] = useState<string[]>([]),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [starting, setStarting] = useState(false),
    [error, setError] = useState(""),
    [wait, setWait] = useState(0);
  const begun = useRef(false);
  const refresh = useCallback(async () => {
    setSystem(await window.assess.systemCheck());
    setAllowed(await window.assess.permissions());
  }, []);
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);
  const listDevices = useCallback(
    () => navigator.mediaDevices.enumerateDevices().then(setDevices),
    [],
  );
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    void (async () => {
      if (policy.camera) {
        await window.assess.requestPermission("camera");
        await capture.startCamera();
      }
      if (policy.microphone) {
        await window.assess.requestPermission("microphone");
        await capture.startMicrophone();
      }
      await listDevices();
    })();
  }, [policy, listDevices]);
  useEffect(() => {
    navigator.mediaDevices.addEventListener("devicechange", listDevices);
    return () =>
      navigator.mediaDevices.removeEventListener("devicechange", listDevices);
  }, [listDevices]);
  // The countdown follows the server's clock, not this computer's.
  const startsAt = brief ? Date.parse(brief.assessment.startsAt) : 0,
    serverNow = brief ? Date.parse(brief.serverNow) : 0;
  useEffect(() => {
    if (!startsAt) return;
    const mounted = performance.now();
    const tick = () =>
      setWait(
        Math.max(
          0,
          Math.ceil(
            (startsAt - serverNow - (performance.now() - mounted)) / 1000,
          ),
        ),
      );
    const first = setTimeout(tick, 0),
      timer = setInterval(tick, 500);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [startsAt, serverNow]);
  const settings = (kind: "camera" | "microphone" | "screen") => ({
    label: "Open system settings",
    run: () => window.assess.openPermissionSettings(kind),
  });
  const open = system?.blockedApps.filter((n) => !declared.includes(n)) || [];
  const checks: Check[] = [
    {
      id: "connection",
      title: "Internet connection",
      state: !system ? "wait" : system.connection.ok ? "pass" : "fail",
      text: !system
        ? "Checking"
        : system.connection.ok
          ? system.connection.milliseconds > 2500
            ? "Working, but slow. Move closer to your router if you can."
            : "Working"
          : "The club website can’t be reached. Check your Wi-Fi or cable.",
    },
    ...(policy.singleDisplay
      ? [
          {
            id: "display",
            title: "One display",
            state: !system ? "wait" : system.displays === 1 ? "pass" : "fail",
            text: !system
              ? "Checking"
              : system.displays === 1
                ? "Only this display is connected"
                : `${system.displays} displays are connected. Unplug the others.`,
          } satisfies Check,
        ]
      : []),
    {
      id: "programs",
      title: "Other programs",
      state: !system ? "wait" : open.length ? "fail" : "pass",
      text: !system
        ? "Checking"
        : open.length
          ? `Close ${new Intl.ListFormat("en").format(open)}. If the window is already gone, quit it from the ${platform === "darwin" ? "menu bar" : "system tray"}.`
          : declared.length
            ? `${new Intl.ListFormat("en").format(declared)} will be noted for your assessment managers`
            : "Nothing is sharing or controlling this screen",
      action: open.length
        ? {
            label: "I can’t close it",
            run: () => setDeclared((d) => [...new Set([...d, ...open])]),
          }
        : undefined,
    },
    ...(policy.camera
      ? [
          {
            id: "camera",
            title: "Camera",
            state:
              live.camera === "on"
                ? live.virtualCamera
                  ? "fail"
                  : "pass"
                : live.camera === "starting" ||
                    (!live.error.camera && live.camera === "off")
                  ? "wait"
                  : "fail",
            text:
              live.camera === "on"
                ? live.virtualCamera
                  ? "This is a virtual camera. Choose your real one below the picture."
                  : "Working"
                : live.error.camera || "Starting",
            action: live.error.camera
              ? allowed?.camera === "denied"
                ? settings("camera")
                : { label: "Try again", run: () => void capture.startCamera() }
              : undefined,
          } satisfies Check,
        ]
      : []),
    ...(policy.camera && policy.faceChecks
      ? [
          {
            id: "face",
            title: "Your face in view",
            state:
              live.camera !== "on"
                ? "wait"
                : live.dark
                  ? "fail"
                  : live.blind || live.faces === 1
                    ? "pass"
                    : live.faces === -1
                      ? "wait"
                      : "fail",
            text:
              live.camera !== "on"
                ? "Waiting for the camera"
                : live.dark
                  ? "Too dark. Turn on a light or uncover the camera."
                  : live.blind
                    ? "This computer can’t run the check, so a person will look instead."
                    : live.faces === 1
                      ? "Clear"
                      : live.faces > 1
                        ? "More than one face is in view. You need to be alone."
                        : live.faces === 0
                          ? "Sit facing the camera, with light in front of you."
                          : "Looking",
          } satisfies Check,
        ]
      : []),
    ...(policy.microphone
      ? [
          {
            id: "microphone",
            title: "Microphone",
            state:
              live.microphone === "on"
                ? live.heard
                  ? "pass"
                  : "wait"
                : live.error.microphone
                  ? "fail"
                  : "wait",
            text:
              live.microphone === "on"
                ? live.heard
                  ? "We can hear you"
                  : "Say something out loud"
                : live.error.microphone || "Starting",
            action: live.error.microphone
              ? allowed?.microphone === "denied"
                ? settings("microphone")
                : {
                    label: "Try again",
                    run: () => void capture.startMicrophone(),
                  }
              : undefined,
          } satisfies Check,
        ]
      : []),
    ...(policy.screen
      ? [
          {
            id: "screen",
            title: "Screen recording",
            state:
              live.screen === "on"
                ? "pass"
                : live.error.screen
                  ? "fail"
                  : "wait",
            text:
              live.screen === "on"
                ? "Ready"
                : live.error.screen
                  ? platform === "darwin"
                    ? "Turn on BITSQuant Assess under Screen Recording in System Settings, then restart the app and open the assessment again."
                    : live.error.screen
                  : "Your whole screen will be recorded",
            action:
              live.screen === "on" || live.screen === "starting"
                ? undefined
                : live.error.screen && platform === "darwin"
                  ? allowed?.screen === "granted"
                    ? {
                        label: "Restart the app",
                        run: () => window.assess.relaunch(),
                      }
                    : settings("screen")
                  : {
                      label: live.error.screen
                        ? "Try again"
                        : "Allow screen recording",
                      run: () => void capture.startScreen(),
                    },
          } satisfies Check,
        ]
      : []),
  ];
  const passed = checks.filter((c) => c.state === "pass").length,
    ready = passed === checks.length;
  async function start() {
    setStarting(true);
    setError("");
    const result = await window.assess.start(declared);
    if (!result.ok) {
      setError(result.message);
      setStarting(false);
      void refresh();
    }
  }
  function leave() {
    capture.release();
    if (brief) window.assess.home();
    else window.assess.practice(false);
  }
  const cameras = devices.filter((d) => d.kind === "videoinput" && d.deviceId),
    microphones = devices.filter(
      (d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default",
    );
  return (
    <main className="setup">
      <section className="setup-list" aria-label="Setup checks">
        <div className="setup-head">
          <Mark filled={Math.round((passed / checks.length) * DIGITS)} />
          <div>
            <h1>{brief ? "Set up your computer" : "Test this computer"}</h1>
            <p className="quiet" role="status">
              {ready
                ? brief
                  ? "Everything is ready."
                  : "This computer is ready for assessments."
                : `${passed} of ${checks.length} ready`}
            </p>
          </div>
        </div>
        <ol>
          {checks.map((check) => (
            <li key={check.id} className={check.state}>
              <span className="state" aria-hidden="true" />
              <div>
                <strong>{check.title}</strong>
                <span className="sr">
                  {{ pass: "ready", fail: "needs attention", wait: "waiting" }[
                    check.state
                  ] + ": "}
                </span>
                <p>{check.text}</p>
              </div>
              {check.action && (
                <button onClick={check.action.run}>{check.action.label}</button>
              )}
            </li>
          ))}
        </ol>
      </section>
      <section className="setup-stage" aria-label="Camera and microphone">
        <div className={`viewfinder ${live.faces === 1 ? "good" : ""}`}>
          {live.camera === "on" ? (
            <CameraView label="Your camera" />
          ) : (
            <p>
              {policy.camera
                ? live.error.camera || "Starting your camera"
                : "The camera is not used in this assessment"}
            </p>
          )}
        </div>
        <div className="devices">
          {policy.camera && (
            <label>
              Camera
              <select
                value={live.cameraId}
                disabled={!cameras.length}
                onChange={(e) => void capture.startCamera(e.target.value)}
              >
                {!cameras.length && <option>None found</option>}
                {cameras.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Camera"}
                  </option>
                ))}
              </select>
            </label>
          )}
          {policy.microphone && (
            <label>
              Microphone
              <select
                value={
                  microphones.some((d) => d.deviceId === live.microphoneId)
                    ? live.microphoneId
                    : ""
                }
                disabled={!microphones.length}
                onChange={(e) => void capture.startMicrophone(e.target.value)}
              >
                {!microphones.some((d) => d.deviceId === live.microphoneId) && (
                  <option value="">
                    {microphones.length ? "System default" : "None found"}
                  </option>
                )}
                {microphones.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Microphone"}
                  </option>
                ))}
              </select>
              <Meter level={live.level} />
            </label>
          )}
        </div>
        {system?.onBattery && (
          <p className="notice">
            You’re on battery. Plug in your charger before you start.
          </p>
        )}
        {error && (
          <p className="notice stop" role="alert">
            {error}
          </p>
        )}
        <div className="row end">
          <button onClick={leave}>{brief ? "Not now" : "Done"}</button>
          {brief && (
            <button
              className="primary"
              disabled={!ready || starting || wait > 0}
              onClick={start}
            >
              {starting
                ? "Starting…"
                : wait > 0
                  ? `Opens in ${clock(wait)}`
                  : brief.assessment.resuming
                    ? "Resume assessment"
                    : "Start assessment"}
            </button>
          )}
        </div>
        {brief && (
          <p className="quiet right">
            {brief.assessment.resuming
              ? "Your saved answers are waiting. The timer has kept running."
              : `Starting opens the questions, fills the screen and starts your ${brief.assessment.durationMinutes} minutes.`}
          </p>
        )}
      </section>
    </main>
  );
}
