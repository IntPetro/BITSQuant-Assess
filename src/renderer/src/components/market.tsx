import { useEffect, useRef } from "react";
import { animateMarket } from "../lib/market";
// The club logo at full size, drawn only on the home screen.
export function Market() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => animateMarket(ref.current!), []);
  return <canvas ref={ref} className="market" aria-hidden="true" />;
}
