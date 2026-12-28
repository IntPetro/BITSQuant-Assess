// Members may cut, copy and paste inside their own answers. The system
// clipboard is never read or written, so nothing travels in or out.
let held = "";
const field = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && target.type === "text")
    ? target
    : null;
function insert(target: HTMLTextAreaElement | HTMLInputElement, text: string) {
  const start = target.selectionStart ?? target.value.length,
    end = target.selectionEnd ?? start;
  const next = target.value.slice(0, start) + text + target.value.slice(end);
  if (target.maxLength > 0 && next.length > target.maxLength) return;
  // The native setter is what lets React notice the change.
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(target),
    "value",
  )!.set!.call(target, next);
  target.selectionStart = target.selectionEnd = start + text.length;
  target.dispatchEvent(new Event("input", { bubbles: true }));
}
export function guardClipboard(onBlocked: () => void) {
  let last = 0;
  const blocked = () => {
    if (Date.now() - last > 3000) onBlocked();
    last = Date.now();
  };
  const take = (event: ClipboardEvent) => {
    event.preventDefault();
    const target = field(event.target);
    const text = target?.value.slice(
      target.selectionStart ?? 0,
      target.selectionEnd ?? 0,
    );
    if (!target || !text) {
      if (!target && String(getSelection())) blocked();
      return;
    }
    held = text;
    if (event.type === "cut") insert(target, "");
  };
  const paste = (event: ClipboardEvent) => {
    event.preventDefault();
    const target = field(event.target);
    if (target && held) insert(target, held);
    else blocked();
  };
  const stop = (event: Event) => event.preventDefault();
  document.addEventListener("copy", take);
  document.addEventListener("cut", take);
  document.addEventListener("paste", paste);
  for (const name of ["drop", "dragover", "dragstart", "contextmenu"])
    document.addEventListener(name, stop);
  return () => {
    held = "";
    document.removeEventListener("copy", take);
    document.removeEventListener("cut", take);
    document.removeEventListener("paste", paste);
    for (const name of ["drop", "dragover", "dragstart", "contextmenu"])
      document.removeEventListener(name, stop);
  };
}
