import { logoCells, logoOne, logoOutline, logoZero } from "./logo-data";
// The club mark. Its ten digits are real state: during setup they fill with
// ones as checks pass. Without `filled` it shows the club's own pattern.
export function Mark({
  filled,
  className = "",
}: {
  filled?: number;
  className?: string;
}) {
  return (
    <svg
      className={`mark ${className}`}
      viewBox="65 115 910 885"
      aria-hidden="true"
    >
      <path d={logoOutline} fill="currentColor" fillRule="evenodd" />
      <g fillRule="evenodd">
        {logoCells.map(({ x, y, bit }, i) => {
          const one = filled === undefined ? bit === 1 : i < filled;
          return (
            <g key={i} transform={`translate(${x} ${y})`}>
              <path className={`digit ${one ? "" : "shown"}`} d={logoZero} />
              <path
                className={`digit ${one ? "shown" : ""} ${filled !== undefined ? "one" : ""}`}
                d={logoOne}
              />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
export const DIGITS = logoCells.length;
