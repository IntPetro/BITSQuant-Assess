import type { FinishReason } from "../../../shared/types";
import { DIGITS, Mark } from "../components/mark";
import { useUploads } from "../components/ui";
const words: Record<FinishReason, [string, string]> = {
  submitted: [
    "Submitted",
    "Your answers are in. Results appear on the website once your assessment managers release them.",
  ],
  time: [
    "Time’s up",
    "Your saved answers were submitted. Results appear on the website once your assessment managers release them.",
  ],
  violations: [
    "Submitted automatically",
    "This attempt reached its violation limit, so your saved answers were submitted. If you think something was recorded by mistake, talk to your assessment managers. They can check the recording.",
  ],
  closed: [
    "This attempt has ended",
    "It was closed by an assessment manager or opened on another computer. Answers that were saved are kept.",
  ],
  left: [
    "You left the assessment",
    "It has not been submitted and the timer is still running. To continue, open it again from the assessment page on the website.",
  ],
};
export function Finished({
  title,
  reason,
}: {
  title: string;
  reason: FinishReason;
}) {
  const uploads = useUploads();
  const [heading, text] = words[reason];
  const share = uploads.total
    ? (uploads.total - uploads.pending) / uploads.total
    : 1;
  return (
    <main className="finished">
      <Mark
        filled={uploads.pending ? Math.floor(share * (DIGITS - 1)) : DIGITS}
      />
      <h1>{heading}</h1>
      <p className="quiet">{title}</p>
      <p className="lede">{text}</p>
      <p
        className={`notice ${uploads.failing && uploads.pending ? "stop" : ""}`}
        role="status"
      >
        {!uploads.pending
          ? "Everything has been uploaded. You can close the app."
          : uploads.failing
            ? `${uploads.pending} recordings are waiting for a connection. Get back online and keep the app open.`
            : `Uploading the last ${uploads.pending} recordings. Keep the app open and stay online.`}
      </p>
      {uploads.pending > 0 && (
        <p className="quiet">
          If you have to close it, the rest uploads the next time you open the
          app.
        </p>
      )}
      <div className="row">
        <button onClick={() => window.assess.openWebsite()}>
          {reason === "left" ? "Go to your assessments" : "Open the website"}
        </button>
        <button
          className={uploads.pending ? "" : "primary"}
          onClick={() => window.assess.quit()}
        >
          Close the app
        </button>
      </div>
    </main>
  );
}
