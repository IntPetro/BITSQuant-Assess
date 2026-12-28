import { useState } from "react";
import type { Brief } from "../../../shared/types";
import { MathText } from "../components/math";
const list = (items: string[]) => new Intl.ListFormat("en").format(items);
export function BriefScreen({
  brief,
  onAgree,
}: {
  brief: Brief;
  onAgree: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const { assessment: a } = brief,
    p = a.proctoring;
  const time = (v: string) =>
    new Intl.DateTimeFormat("en-IN", {
      timeStyle: "short",
      dateStyle: "medium",
      timeZone: "Asia/Kolkata",
    }).format(new Date(v));
  const recorded = [
    p.camera && "your camera",
    p.microphone && "your microphone",
    p.screen && "everything on your screen",
  ].filter((v): v is string => !!v);
  return (
    <main className="brief">
      <div className="brief-main">
        <p className="quiet">Signed in as {brief.member.name}</p>
        <h1>{a.title}</h1>
        {a.description && <p className="lede">{a.description}</p>}
        <dl className="facts">
          <div>
            <dt>Time allowed</dt>
            <dd>{a.durationMinutes} min</dd>
          </div>
          <div>
            <dt>Questions</dt>
            <dd>{a.questions}</dd>
          </div>
          <div>
            <dt>Marks</dt>
            <dd>{a.marks}</dd>
          </div>
          <div>
            <dt>Closes</dt>
            <dd className="small">{time(a.endsAt)} IST</dd>
          </div>
        </dl>
        <h2>Instructions</h2>
        <MathText
          text={
            a.instructions ||
            "Answer every question carefully. Blank answers get zero marks."
          }
        />
        <h2>What you may use</h2>
        <MathText
          text={
            a.resources ||
            "Nothing has been listed. Ask your assessment manager before using notes, books or a calculator."
          }
        />
      </div>
      <aside className="brief-side">
        <h2>While you take this</h2>
        <ul>
          {recorded.length > 0 && (
            <li>
              <strong>Recording.</strong> The app records {list(recorded)}, from
              when you start until you submit.
            </li>
          )}
          <li>
            <strong>Your screen is locked to this app.</strong> Leaving it,
            blocked shortcuts, extra displays and screen-sharing or
            remote-control programs are noted with the time.
          </li>
          {p.camera && p.faceChecks && (
            <li>
              <strong>Face check.</strong> Your computer checks that one person
              is in view and facing the screen. It does not identify you.
              Looking down at your paper is fine.
            </li>
          )}
          <li>
            <strong>People decide, not software.</strong> Your assessment
            managers can watch the recordings and read these notes. A note alone
            proves nothing.
            {recorded.length > 0 &&
              ` Recordings are deleted after ${brief.retentionDays} days.`}
          </li>
          {p.strikeLimit > 0 && (
            <li className="strict">
              <strong>
                Your attempt is submitted automatically after {p.strikeLimit}{" "}
                {p.strikeLimit === 1 ? "violation" : "violations"}.
              </strong>{" "}
              These count: leaving the app, locking the screen, connecting a
              display, or opening a blocked program.
            </li>
          )}
        </ul>
        <label className="agree">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <span>
            I understand and agree
            {recorded.length > 0 && " to being recorded"}
          </span>
        </label>
        <button className="primary wide" disabled={!agreed} onClick={onAgree}>
          Set up my computer
        </button>
        <button className="text wide" onClick={() => window.assess.home()}>
          Not now
        </button>
      </aside>
    </main>
  );
}
