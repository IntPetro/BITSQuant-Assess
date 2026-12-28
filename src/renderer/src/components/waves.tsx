import { useEffect, useRef } from "react";
import { animateWaves } from "../lib/waves";
// The website's waves, drawn only on the home screen.
export function Waves() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => animateWaves(ref.current!), []);
  return <canvas ref={ref} className="waves" aria-hidden="true" />;
}
