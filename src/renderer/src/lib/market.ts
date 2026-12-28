import { logoOne, logoZero } from "../components/logo-data";
// Canvas owns the animation. React never receives frame or pointer updates.
const TICK = 900;
const INK = [6, 8, 13];
const DIM = [17, 30, 78];
const COBALT = [47, 93, 255];
const WHITE = [246, 248, 252];
// Glyph box and spacing in the logo's own units.
const BAR = 160,
  STEP = 136,
  GLYPH = 100;
const AWAY = -1e6;
type Cell = { bit: number; flip: number };
type Bar = {
  x: number;
  width: number;
  limit: number;
  noise: number;
  push: number;
  height: number;
  lit: number;
  cells: Cell[];
};
const mix = (a: number[], b: number[], t: number) =>
  `rgb(${a.map((v, i) => Math.round(v + (b[i]! - v) * t)).join(" ")})`;
const clamp = (v: number, low: number, high: number) =>
  Math.max(low, Math.min(high, v));
export function animateMarket(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const ctx = context,
    parent = canvas.parentElement!;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const glyphs = [new Path2D(logoZero), new Path2D(logoOne)];
  let width = 0,
    height = 0,
    ratio = 1,
    frame = 0,
    last = 0,
    nextTick = 0,
    pointer = AWAY,
    intersecting = true,
    bars: Bar[] = [];
  // Repeatable, so a static frame looks the same on every visit.
  let seed = 11;
  const random = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const active = () => intersecting && !document.hidden;
  // Bars climb to the right like the logo, but never run behind the words.
  function goal(bar: Bar) {
    const t = clamp((bar.x + bar.width / 2) / width, 0, 1);
    const rise = 0.13 + 0.62 * t ** 1.7 + bar.noise * 0.07 + bar.push;
    const limit = bar.limit * (0.92 + bar.noise * 0.08);
    return clamp(rise * height, bar.width * 0.9, limit);
  }
  function prepare() {
    const box = canvas.getBoundingClientRect();
    width = box.width;
    height = box.height;
    // Too small to draw, or hidden by a breakpoint.
    if (width < 160 || height < 120) {
      width = 0;
      return;
    }
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const words = [...parent.querySelectorAll("[data-clear]")].map((el) => {
      const r = el.getBoundingClientRect();
      return { right: r.right - box.left, bottom: r.bottom - box.top };
    });
    const count = clamp(Math.round(width / 74), 7, 30),
      pitch = width / count,
      gap = Math.max(4, Math.round(pitch * 0.12));
    seed = 11;
    bars = Array.from({ length: count }, (_, i) => {
      const x = Math.round(i * pitch + gap / 2),
        w = Math.round((i + 1) * pitch - gap / 2) - x;
      const floor = words
        .filter((r) => r.right + pitch * 0.4 > x)
        .reduce(
          (low, r) => Math.max(low, r.bottom + pitch * 0.9),
          height * 0.12,
        );
      const bar: Bar = {
        x,
        width: w,
        limit: Math.max(w * 0.9, height - floor),
        noise: i === count - 1 ? 1 : random() * 1.7 - 1,
        push: 0,
        height: 0,
        lit: 0,
        cells: Array.from({ length: 24 }, () => ({
          bit: random() > 0.45 ? 1 : 0,
          flip: 1,
        })),
      };
      bar.height = goal(bar);
      return bar;
    });
  }
  function trade() {
    for (let i = 0; i < Math.ceil(bars.length / 4); i++) {
      const bar = bars[Math.floor(random() * bars.length)]!,
        last = bar === bars[bars.length - 1];
      if (!last)
        bar.noise = clamp(bar.noise + (random() * 2 - 1) * 1.1, -1, 0.7);
      const cell = bar.cells[Math.floor(random() * 10)]!;
      cell.bit = 1 - cell.bit;
      cell.flip = 0;
    }
  }
  function paint(elapsed: number) {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const follow = 1 - Math.exp(-elapsed / 260),
      fade = 1 - Math.exp(-elapsed / 110);
    for (const [i, bar] of bars.entries()) {
      bar.push *= Math.exp(-elapsed / 1400);
      bar.height += (goal(bar) - bar.height) * follow;
      const over =
        pointer >= bar.x - 6 && pointer < bar.x + bar.width + 6 ? 1 : 0;
      bar.lit += (over - bar.lit) * fade;
      const top = Math.round((height - bar.height) * ratio) / ratio,
        t = bars.length > 1 ? i / (bars.length - 1) : 1;
      const base = DIM.map((v, k) => v + (COBALT[k]! - v) * t ** 1.3);
      ctx.fillStyle = mix(base, WHITE, bar.lit);
      ctx.beginPath();
      ctx.roundRect(bar.x, top, bar.width, height - top + 20, [
        bar.width * 0.1,
        bar.width * 0.1,
        0,
        0,
      ]);
      ctx.fill();
      ctx.fillStyle = mix(INK, COBALT, bar.lit);
      const scale = bar.width / BAR;
      for (let k = 0; k < bar.cells.length; k++) {
        const cell = bar.cells[k]!;
        if (cell.flip < 1) cell.flip = Math.min(1, cell.flip + elapsed / 420);
        const middle = height - (k + 0.62) * STEP * scale;
        if (middle - GLYPH * 0.66 * scale < top) break;
        // Squash, swap at the thinnest point, and open again.
        const squash = Math.max(0.06, Math.abs(1 - cell.flip * 2));
        const bit = cell.flip < 0.5 ? 1 - cell.bit : cell.bit;
        ctx.setTransform(
          scale * ratio,
          0,
          0,
          scale * squash * ratio,
          (bar.x + bar.width / 2) * ratio,
          middle * ratio,
        );
        ctx.fill(glyphs[bit]!, "evenodd");
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    line();
    canvas.dataset.rendered = "true";
  }
  function line() {
    if (bars.length < 3) return;
    const pitch = width / bars.length,
      lift = pitch * 0.42,
      weight = clamp(pitch * 0.13, 4, 10);
    const points = bars.map((b) => ({
      x: b.x + b.width / 2,
      y: height - b.height - lift,
    }));
    const end = points[points.length - 1]!,
      before = points[points.length - 2]!;
    const angle = Math.min(
      -0.45,
      Math.atan2(end.y - before.y, end.x - before.x) - 0.1,
    );
    const tip = {
      x: end.x - weight,
      y: end.y + Math.sin(angle) * pitch * 0.3,
    };
    ctx.strokeStyle = ctx.fillStyle = mix(WHITE, WHITE, 0);
    ctx.lineWidth = weight;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-weight, points[0]!.y);
    for (const [i, p] of points.entries()) {
      const next = points[i + 1];
      if (next)
        ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
      else ctx.quadraticCurveTo(p.x, p.y, tip.x, tip.y);
    }
    ctx.stroke();
    const size = weight * 2.3;
    ctx.save();
    ctx.translate(tip.x, tip.y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size * 1.25, 0);
    ctx.lineTo(-size * 0.45, -size);
    ctx.lineTo(-size * 0.45, size);
    ctx.closePath();
    ctx.lineWidth = weight * 0.7;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }
  function tick(time: number) {
    frame = 0;
    if (!active() || motion.matches) return;
    if (time >= nextTick) {
      trade();
      nextTick = time + TICK;
    }
    paint(last ? Math.min(64, time - last) : 16);
    last = time;
    frame = requestAnimationFrame(tick);
  }
  function resume() {
    cancelAnimationFrame(frame);
    frame = last = 0;
    if (!active() || !width) return;
    if (motion.matches) paint(0);
    else frame = requestAnimationFrame(tick);
  }
  function resize() {
    prepare();
    resume();
  }
  const move = (e: PointerEvent) => {
    pointer =
      e.pointerType === "touch"
        ? AWAY
        : e.clientX - canvas.getBoundingClientRect().left;
  };
  const leave = () => {
    pointer = AWAY;
  };
  // Clicking empty space is a market order: price jumps there and drifts back.
  const press = (e: PointerEvent) => {
    if (motion.matches || (e.target as Element).closest("a,button,input,form"))
      return;
    const at = e.clientX - canvas.getBoundingClientRect().left;
    for (const bar of bars) {
      const distance = Math.abs(bar.x + bar.width / 2 - at) / (width / 9);
      bar.push = Math.max(bar.push, 0.24 * Math.exp(-distance * distance));
      if (distance < 1)
        for (const [k, cell] of bar.cells.entries()) {
          cell.bit = 1 - cell.bit;
          cell.flip = -k * 0.12;
        }
    }
  };
  const observer = new IntersectionObserver((entries) => {
    intersecting = entries[0]!.isIntersecting;
    resume();
  });
  const size = new ResizeObserver(resize);
  observer.observe(canvas);
  size.observe(canvas);
  resize();
  // Words move once the display font arrives.
  document.fonts?.ready.then(resize);
  parent.addEventListener("pointermove", move, { passive: true });
  parent.addEventListener("pointerleave", leave);
  parent.addEventListener("pointerdown", press);
  document.addEventListener("visibilitychange", resume);
  motion.addEventListener("change", resume);
  return () => {
    cancelAnimationFrame(frame);
    intersecting = false;
    bars = [];
    observer.disconnect();
    size.disconnect();
    parent.removeEventListener("pointermove", move);
    parent.removeEventListener("pointerleave", leave);
    parent.removeEventListener("pointerdown", press);
    document.removeEventListener("visibilitychange", resume);
    motion.removeEventListener("change", resume);
  };
}
