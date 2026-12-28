import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../shared/types";
const listen =
  (channel: string) =>
  <T>(fn: (value: T) => void) => {
    const listener = (_event: unknown, value: T) => fn(value);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.off(channel, listener);
    };
  };
const invoke =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args);
const send =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.send(channel, ...args);
const bridge: Bridge = {
  getState: invoke("state"),
  onState: listen("state"),
  onCover: listen("cover"),
  onUploads: listen("uploads"),
  onSync: listen("sync"),
  onOnline: listen("online"),
  onNotice: listen("notice"),
  onLeaveRequest: listen("leave-request"),
  onEnded: listen("ended"),
  openWebsite: send("website"),
  practice: send("practice"),
  systemCheck: invoke("system-check"),
  permissions: invoke("permissions"),
  requestPermission: invoke("request-permission"),
  openPermissionSettings: send("permission-settings"),
  relaunch: send("relaunch"),
  start: invoke("start"),
  save: invoke("save"),
  keep: send("keep"),
  submit: invoke("submit"),
  finish: send("finish"),
  report: send("report"),
  media: send("media"),
  segment: invoke("segment") as Bridge["segment"],
  home: send("home"),
  quit: send("quit"),
};
contextBridge.exposeInMainWorld("assess", bridge);
