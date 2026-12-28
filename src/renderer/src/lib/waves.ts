// Three sheets of translucent silk. Each one is a mesh the graphics card bends,
// lit the way real silk is: where a fold turns edge-on, the light piles up.
// Canvas owns the animation. React never receives frame or pointer updates.
const RIBBONS = 3,
  ALONG = 260,
  ACROSS = 72,
  RIPPLES = 4,
  QUIET = 4;
const vertex = `#version 300 es
precision highp float;
in vec2 grid;
uniform vec2 size;
uniform float time, ribbon;
uniform vec3 pointer;
uniform vec4 ripples[${RIPPLES}];
out float across, density, along;
float sheet(float x, float v) {
  float k = x * size.x / clamp(size.x, 620., 1500.);
  float r = ribbon, t = time;
  float s = v - .5;
  // The spine climbs to the right, like the arrow in the logo.
  float y = .30 + .34 * smoothstep(.0, 1.05, x) - r * .055;
  y += .085 * sin(k * 5.1 - t * .9 + r * 1.15);
  y += .035 * sin(k * 9.3 + t * .7 + r * 2.1 + s * 1.3);
  // Width breathes and twists, so the sheet pinches and turns over.
  float open = .17 + .15 * smoothstep(.05, .75, x) + .03 * r;
  y += s * open * 2. * sin(k * 3.5 + t * .55 + r * 1.9 + s * 1.5);
  y += .03 * sin(s * 7. + k * 4. - t * 1.1 + r);
  float d = (x - pointer.x) * size.x / size.y;
  y += (pointer.y - y) * pointer.z * .42 * exp(-d * d * 9.);
  for (int i = 0; i < ${RIPPLES}; i++) {
    float e = abs(x - ripples[i].x) * size.x / size.y;
    float age = ripples[i].z, front = e - age * .95;
    y += ripples[i].w * .13 * exp(-front * front * 26.) * exp(-age * 1.5)
      * cos(front * 11.) * (1. - .5 * abs(s));
  }
  return y;
}
void main() {
  float x = grid.x * 1.04 - .02, v = grid.y;
  float y = sheet(x, v);
  float spread = abs(sheet(x, v + .012) - sheet(x, v - .012)) / .024;
  density = .055 / (spread + .035);
  across = v;
  along = x;
  gl_Position = vec4(x * 2. - 1., y * 2. - 1., 0., 1.);
}`;
const fragment = `#version 300 es
precision highp float;
in float across, density, along;
uniform vec2 size;
uniform float ribbon, scale;
uniform vec4 quiet[${QUIET}];
out vec4 color;
float noise(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
void main() {
  // Threads stay one pixel wide until they are too close to tell apart.
  float n = across * 46., w = fwidth(n);
  float thread = 1. - smoothstep(.55, 1.25, abs(fract(n) - .5) / max(w, 1e-4));
  thread = mix(thread, .9 * min(1., w * 2.), smoothstep(.35, .8, w));
  float edge = smoothstep(0., .05, across) * smoothstep(1., .95, across);
  float light = density * (.46 + .34 * edge) + thread * (.15 + density * .8);
  light *= smoothstep(-.02, .32, along) * .75 + .25;
  vec3 deep = vec3(.045, .13, .92), sky = vec3(.20, .50, 1.), ice = vec3(.74, .88, 1.);
  vec3 tint = mix(deep, sky, smoothstep(.15, .95, along + ribbon * .12 - .1));
  vec3 c = tint * light + ice * pow(max(light - .46, 0.), 1.5) * 1.1;
  // Dim behind text, so words stay readable wherever the silk drifts.
  vec2 p = vec2(gl_FragCoord.x, size.y * scale - gl_FragCoord.y) / scale;
  float dim = 1.;
  for (int i = 0; i < ${QUIET}; i++) {
    vec2 far = max(quiet[i].xy - p, p - quiet[i].zw);
    dim = min(dim, mix(.09, 1., smoothstep(0., 130., length(max(far, 0.)))));
  }
  c *= dim;
  color = vec4(c + (noise(gl_FragCoord.xy) - .5) / 255., 1.);
}`;
type Ripple = { x: number; y: number; born: number };
export function animateWaves(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: true,
    powerPreference: "high-performance",
  });
  const parent = canvas.parentElement!,
    motion = matchMedia("(prefers-reduced-motion: reduce)");
  // Without WebGL the stylesheet hides the canvas and shows a still.
  const still = (on: boolean) => parent.toggleAttribute("data-still", on);
  if (!gl) {
    still(true);
    return () => still(false);
  }
  const names = [
    "size",
    "time",
    "ribbon",
    "pointer",
    "ripples",
    "scale",
    "quiet",
  ] as const;
  const u = {} as Record<(typeof names)[number], WebGLUniformLocation | null>;
  function setup() {
    const program = build(gl!);
    still(!program);
    if (program)
      for (const name of names) u[name] = gl!.getUniformLocation(program, name);
    return !!program;
  }
  let width = 0,
    height = 0,
    scale = 1,
    quality = 1,
    frame = 0,
    last = 0,
    clock = 30,
    slow = 0,
    stuck = 0,
    intersecting = true,
    lost = !setup(),
    ripples: Ripple[] = [];
  const hand = { x: 0.7, y: 0.5, toX: 0.7, toY: 0.5, on: 0, to: 0 };
  const active = () => intersecting && !document.hidden && !lost;
  function prepare() {
    const box = canvas.getBoundingClientRect();
    width = box.width;
    height = box.height;
    // Too small to draw, or hidden by a breakpoint.
    if (width < 160 || height < 120) {
      width = 0;
      return;
    }
    // About four million pixels is as sharp as anyone can see here.
    scale =
      Math.min(devicePixelRatio || 1, 2, Math.sqrt(4e6 / (width * height))) *
      quality;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const quiet = new Float32Array(QUIET * 4).fill(-1e5);
    [...parent.querySelectorAll("[data-quiet]")]
      .slice(0, QUIET)
      .forEach((el, i) => {
        const r = el.getBoundingClientRect();
        quiet.set(
          [
            r.left - box.left,
            r.top - box.top,
            r.right - box.left,
            r.bottom - box.top,
          ],
          i * 4,
        );
      });
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(u.size, width, height);
    gl!.uniform1f(u.scale, scale);
    gl!.uniform4fv(u.quiet, quiet);
  }
  function paint(elapsed: number) {
    clock += elapsed / 1000;
    const follow = 1 - Math.exp(-elapsed / 180);
    hand.x += (hand.toX - hand.x) * follow;
    hand.y += (hand.toY - hand.y) * follow;
    hand.on += (hand.to - hand.on) * (1 - Math.exp(-elapsed / 420));
    ripples = ripples.filter((r) => clock - r.born < 4);
    const data = new Float32Array(RIPPLES * 4);
    ripples.forEach((r, i) => data.set([r.x, r.y, clock - r.born, 1], i * 4));
    gl!.uniform1f(u.time, clock * 0.42);
    gl!.uniform3f(u.pointer, hand.x, hand.y, hand.on);
    gl!.uniform4fv(u.ripples, data);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    for (let r = 0; r < RIBBONS; r++) {
      gl!.uniform1f(u.ribbon, r);
      gl!.drawElements(
        gl!.TRIANGLES,
        ALONG * ACROSS * 6,
        gl!.UNSIGNED_SHORT,
        0,
      );
    }
    canvas.dataset.rendered = "true";
  }
  function tick(time: number) {
    frame = 0;
    if (!active() || motion.matches) return;
    const elapsed = last ? time - last : 16;
    last = time;
    paint(Math.min(64, elapsed));
    // A struggling computer gets a softer picture, never a slower page.
    slow = elapsed > 24 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 24 && quality > 0.6) {
      quality *= 0.8;
      slow = 0;
      prepare();
    }
    // Without a graphics card even that can crawl. Then hold still.
    stuck = elapsed > 100 ? stuck + 1 : 0;
    if (stuck < 60) frame = requestAnimationFrame(tick);
  }
  function resume() {
    cancelAnimationFrame(frame);
    frame = last = stuck = 0;
    if (!active() || !width) return;
    if (motion.matches) paint(0);
    else frame = requestAnimationFrame(tick);
  }
  function resize() {
    if (lost) return;
    prepare();
    resume();
  }
  const place = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - box.left) / box.width,
      y: 1 - (e.clientY - box.top) / box.height,
    };
  };
  const move = (e: PointerEvent) => {
    const p = place(e);
    if (!hand.to) [hand.x, hand.y] = [p.x, p.y];
    [hand.toX, hand.toY] = [p.x, p.y];
    hand.to = e.pointerType === "touch" ? 0 : 1;
  };
  const leave = () => {
    hand.to = 0;
  };
  const press = (e: PointerEvent) => {
    if ((e.target as Element).closest("a,button,input,form")) return;
    ripples = [...ripples, { ...place(e), born: clock }].slice(-RIPPLES);
  };
  // Drivers restart. Cover the gap, then pick up where we left off.
  const gone = (e: Event) => {
    e.preventDefault();
    lost = true;
    cancelAnimationFrame(frame);
    still(true);
  };
  const back = () => {
    lost = !setup();
    resize();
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
  canvas.addEventListener("webglcontextlost", gone);
  canvas.addEventListener("webglcontextrestored", back);
  document.addEventListener("visibilitychange", resume);
  motion.addEventListener("change", resume);
  return () => {
    intersecting = false;
    cancelAnimationFrame(frame);
    observer.disconnect();
    size.disconnect();
    parent.removeEventListener("pointermove", move);
    parent.removeEventListener("pointerleave", leave);
    parent.removeEventListener("pointerdown", press);
    canvas.removeEventListener("webglcontextlost", gone);
    canvas.removeEventListener("webglcontextrestored", back);
    still(false);
    document.removeEventListener("visibilitychange", resume);
    motion.removeEventListener("change", resume);
  };
}
function build(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const points = new Float32Array((ALONG + 1) * (ACROSS + 1) * 2),
    order = new Uint16Array(ALONG * ACROSS * 6);
  let p = 0,
    o = 0;
  for (let j = 0; j <= ACROSS; j++)
    for (let i = 0; i <= ALONG; i++) {
      points[p++] = i / ALONG;
      points[p++] = j / ACROSS;
      if (i === ALONG || j === ACROSS) continue;
      const a = j * (ALONG + 1) + i,
        b = a + ALONG + 1;
      order.set([a, b, a + 1, a + 1, b, b + 1], o);
      o += 6;
    }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
  const grid = gl.getAttribLocation(program, "grid");
  gl.enableVertexAttribArray(grid);
  gl.vertexAttribPointer(grid, 2, gl.FLOAT, false, 0, 0);
  // Light adds to light.
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(6 / 255, 8 / 255, 13 / 255, 1);
  return program;
}
