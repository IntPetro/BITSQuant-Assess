// Where launch links may point. A link is untrusted input: anyone can write
// bitsquant://launch?server=https://example.com, and the app must never hand a
// camera feed to a server that a link picked.
export const PRODUCTION = "https://bitsquant.org";
export type Launch = { ticket: string; server: string };
export function parseLaunch(link: string, allowLocal: boolean): Launch | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== "bitsquant:") return null;
  // Platforms disagree on whether "launch" is the host or the path.
  if ((url.host || url.pathname.replaceAll("/", "")) !== "launch") return null;
  const ticket = url.searchParams.get("ticket") || "";
  if (!/^[\w-]{20,200}$/.test(ticket)) return null;
  let server: URL;
  try {
    server = new URL(url.searchParams.get("server") || PRODUCTION);
  } catch {
    return null;
  }
  const local =
    allowLocal &&
    server.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(server.hostname);
  return server.origin === PRODUCTION || local
    ? { ticket, server: server.origin }
    : null;
}
export const findLink = (args: string[]) =>
  args.find((arg) => arg.startsWith("bitsquant:")) || null;
