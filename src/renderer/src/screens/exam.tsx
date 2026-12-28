import { useEffect, useRef, useState } from "react";
import type { AttemptView, Brief, Cover, Draft } from "../../../shared/types";
import { Answer } from "../components/answer";
import { MathText } from "../components/math";
import { CameraView, Dialog, Meter, useCapture } from "../components/ui";
import { capture } from "../lib/capture";
import { guardClipboard } from "../lib/clipboard";
import { answered, clock } from "../lib/rules";
import { useExam } from "../lib/use-exam";
const empty: Draft = { value: null, marked: false };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const typing = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && target.type === "text");
const hints = {
  face: "We can’t see your face. Move back into view.",
  faces: "More than one face is in view.",
  dark: "The camera is covered or the room is too dark.",
  away: "Keep facing the screen.",
  talking: "",
};
function preference<T extends string>(key: string, fallback: T) {
  try {
    return (localStorage.getItem(key) as T) || fallback;
  } catch {
    return fallback;
  }
}
export function Exam({
  brief,
  view,
  drafts,
}: {
  brief: Brief;
  view: AttemptView;
  drafts: Record<string, Draft>;
}) {
  const policy = brief.assessment.proctoring;
  const exam = useExam(view, drafts, policy);
  const live = useCapture();
  const [index, setIndex] = useState(0),
    [page, setPage] = useState<"question" | "review">("question"),
    [help, setHelp] = useState(false),
    [leave, setLeave] = useState(false),
    [cover, setCover] = useState<Cover>(null),
    [online, setOnline] = useState(true),
    [notice, setNotice] = useState(""),
    [error, setError] = useState(""),
    [excused, setExcused] = useState<string[]>([]),
    [lostFor, setLostFor] = useState(0),
    [sheet, setSheet] = useState<"light" | "dark">(() =>
      preference<"light" | "dark">("sheet", "light"),
    ),
    [size, setSize] = useState(() => Number(preference("size", "1")));
  const total = view.questions.length,
    question = view.questions[index]!,
    draft = exam.values[question.id] || empty;
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      localStorage.setItem("sheet", sheet);
      localStorage.setItem("size", String(size));
    } catch {
      // Preferences only.
    }
  }, [sheet, size]);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [index, page]);
  useEffect(() => window.assess.onCover(setCover), []);
  useEffect(() => window.assess.onOnline(setOnline), []);
  useEffect(() => window.assess.onLeaveRequest(() => setLeave(true)), []);
  useEffect(
    () => guardClipboard(() => window.assess.report("clipboard_blocked")),
    [],
  );
  // Members are told about everything that goes into their record.
  useEffect(() => {
    let timer = 0;
    const off = window.assess.onNotice(({ type, name }) => {
      const text: Partial<Record<typeof type, string>> = {
        focus_lost: "You left the assessment window. This has been noted.",
        fullscreen_exit: "You left full screen. This has been noted.",
        blocked_app: `${name} is running. Close it now. This has been noted.`,
        display_added: "Another display was connected. This has been noted.",
        shortcut_blocked: `${name} is blocked here. This has been noted.`,
        clipboard_blocked:
          "Copy and paste only work inside your own answers. This has been noted.",
        screen_locked: "The screen was locked. This has been noted.",
        multiple_faces: "More than one face was in view. This has been noted.",
        speech_detected:
          "We heard talking. If that wasn’t you, carry on: a person will check.",
      };
      const next = text[type];
      if (!next) return;
      setNotice(next);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(""), 7000);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, []);
  // ---- Devices that stopped ----
  const lost = (["camera", "microphone", "screen"] as const).filter(
    (kind) => policy[kind] && live[kind] !== "on" && !excused.includes(kind),
  );
  const down = lost[0];
  useEffect(() => {
    if (!down) return;
    const since = performance.now();
    const timer = window.setInterval(() => {
      setLostFor(Math.floor((performance.now() - since) / 1000));
      if (down === "camera") void capture.startCamera("");
      if (down === "microphone") void capture.startMicrophone("");
    }, 3000);
    return () => {
      window.clearInterval(timer);
      setLostFor(0);
    };
  }, [down]);
  const hidden = !!cover || !!down || exam.busy;
  // ---- Keyboard ----
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (
        hidden ||
        help ||
        leave ||
        page !== "question" ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        typing(e.target)
      )
        return;
      if (e.key === "ArrowRight" && !(e.target instanceof HTMLInputElement))
        setIndex((i) => Math.min(total - 1, i + 1));
      if (e.key === "ArrowLeft" && !(e.target instanceof HTMLInputElement))
        setIndex((i) => Math.max(0, i - 1));
      const option = question.options[e.key.toUpperCase().charCodeAt(0) - 65];
      if (e.key.length !== 1 || !option) return;
      if (question.type === "single")
        exam.update(question.id, { value: option.id });
      if (question.type === "multiple") {
        const all = Array.isArray(draft.value) ? draft.value : [];
        exam.update(question.id, {
          value: all.includes(option.id)
            ? all.filter((v) => v !== option.id)
            : [...all, option.id],
        });
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });
  const done = view.questions.filter((q) =>
      answered(exam.values[q.id]?.value),
    ).length,
    flagged = view.questions.filter((q) => exam.values[q.id]?.marked).length;
  const wholeTime =
    (Date.parse(view.attempt.deadline) - Date.parse(view.attempt.startedAt)) /
    1000;
  const urgency =
    exam.remaining <= 60 ? "last" : exam.remaining <= 300 ? "soon" : "";
  const recording = [
    live.camera === "on" && "camera",
    live.microphone === "on" && "sound",
    live.screen === "on" && "screen",
  ].filter((v): v is string => !!v);
  const negative = Number(question.negative_marks);
  const saveText = {
    saved: "Saved",
    saving: "Saving",
    waiting: "Offline. Answers are kept on this computer",
    failed: "Not saved",
  }[exam.saving];
  async function submit() {
    setError("");
    const problem = await exam.submit();
    if (problem) setError(problem);
  }
  const go = (i: number) => {
    setIndex(i);
    setPage("question");
  };
  return (
    <div className={`exam sheet-${sheet}`} data-size={size}>
      <header className="bar" inert={hidden}>
        <div className="bar-title">
          <strong>{view.assessment.title}</strong>
          <span
            className={`save ${online ? exam.saving : "waiting"}`}
            role="status"
          >
            {saveText}
          </span>
        </div>
        <div className="bar-tools">
          <button
            className="text"
            aria-label="Smaller text"
            disabled={size <= 0}
            onClick={() => setSize((s) => s - 1)}
          >
            A−
          </button>
          <button
            className="text"
            aria-label="Larger text"
            disabled={size >= 3}
            onClick={() => setSize((s) => s + 1)}
          >
            A+
          </button>
          <button
            className="text"
            onClick={() => setSheet(sheet === "light" ? "dark" : "light")}
          >
            {sheet === "light" ? "Dark page" : "Light page"}
          </button>
          <button className="text" onClick={() => setHelp(true)}>
            Instructions
          </button>
        </div>
        <div className={`timer ${urgency}`}>
          <span className="sr">Time remaining</span>
          <time role="timer" aria-live="off">
            {clock(exam.remaining)}
          </time>
        </div>
        <div className={`elapsed ${urgency}`} aria-hidden="true">
          <span
            style={{
              transform: `scaleX(${Math.min(1, exam.remaining / wholeTime)})`,
            }}
          />
        </div>
      </header>
      <aside className="rail" inert={hidden}>
        <p className="progress">
          <strong>{done}</strong> of {total} answered
        </p>
        <nav aria-label="Questions" className="numbers">
          {view.questions.map((q, i) => {
            const v = exam.values[q.id];
            const has = answered(v?.value);
            return (
              <button
                key={q.id}
                className={`${has ? "has" : ""} ${v?.marked ? "flag" : ""}`}
                aria-current={
                  page === "question" && i === index ? "true" : undefined
                }
                aria-label={`Question ${i + 1}, ${has ? "answered" : "not answered"}${v?.marked ? ", flagged" : ""}`}
                onClick={() => go(i)}
              >
                {i + 1}
              </button>
            );
          })}
        </nav>
        <button
          className={`wide ${page === "review" ? "current" : ""}`}
          onClick={() => setPage("review")}
        >
          Review and submit
        </button>
        {(policy.camera || policy.microphone) && (
          <div className="self">
            {policy.camera && live.camera === "on" && (
              <CameraView label="Your camera, as recorded" />
            )}
            {policy.microphone && <Meter level={live.level} />}
            <p>
              {recording.length
                ? `Recording ${new Intl.ListFormat("en").format(recording)}`
                : "Nothing is being recorded"}
            </p>
          </div>
        )}
      </aside>
      <div className="desk" ref={scroll} inert={hidden}>
        {page === "question" ? (
          <article className="sheet" key={question.id}>
            <header>
              <h1>
                Question {index + 1} <span>of {total}</span>
              </h1>
              <p>
                {plural(Number(question.marks), "mark")}
                {negative > 0
                  ? `, minus ${negative} if wrong`
                  : ", nothing lost if wrong"}
              </p>
            </header>
            <MathText id="prompt" className="prompt" text={question.prompt} />
            <Answer
              question={question}
              draft={draft}
              onChange={(change) => exam.update(question.id, change)}
            />
            {question.type === "multiple" && (
              <p className="rule">
                {question.grading_policy === "partial"
                  ? "Each correct choice earns part of the marks. Any wrong choice gives the wrong-answer result."
                  : "You need every correct choice and no wrong ones."}
              </p>
            )}
            {question.type === "numerical" &&
              (!!question.absolute_tolerance ||
                !!question.relative_tolerance) && (
                <p className="rule">
                  Accepted within{" "}
                  {[
                    !!question.absolute_tolerance &&
                      `${question.absolute_tolerance}`,
                    !!question.relative_tolerance &&
                      `${+(question.relative_tolerance * 100).toPrecision(6)}%`,
                  ]
                    .filter(Boolean)
                    .join(" or ")}{" "}
                  of the exact value.
                </p>
              )}
            {exam.problem && (
              <p className="field-error" role="alert">
                {exam.problem}
              </p>
            )}
            <footer>
              <button
                aria-pressed={draft.marked}
                onClick={() =>
                  exam.update(question.id, { marked: !draft.marked })
                }
              >
                {draft.marked ? "Remove flag" : "Flag for later"}
              </button>
              {["single", "multiple"].includes(question.type) &&
                answered(draft.value) && (
                  <button
                    onClick={() => exam.update(question.id, { value: null })}
                  >
                    Clear answer
                  </button>
                )}
              <span className="spacer" />
              <button
                disabled={index === 0}
                onClick={() => setIndex((i) => i - 1)}
              >
                Back
              </button>
              {index < total - 1 ? (
                <button
                  className="primary"
                  onClick={() => setIndex((i) => i + 1)}
                >
                  Next
                </button>
              ) : (
                <button className="primary" onClick={() => setPage("review")}>
                  Review
                </button>
              )}
            </footer>
          </article>
        ) : (
          <article className="sheet">
            <header>
              <h1>Review and submit</h1>
            </header>
            <p className="summary">
              {done === total
                ? `You’ve answered all ${plural(total, "question")}.`
                : `${plural(total - done, "question")} still ${total - done === 1 ? "has" : "have"} no answer.`}
              {flagged > 0 && ` You flagged ${flagged}.`}
            </p>
            <ul className="review-list">
              {view.questions.map((q, i) => {
                const v = exam.values[q.id],
                  has = answered(v?.value);
                return (
                  <li key={q.id}>
                    <button onClick={() => go(i)}>
                      <span className="n">{i + 1}</span>
                      <MathText inline className="p" text={q.prompt} />
                      {v?.marked && <span className="tag flag">Flagged</span>}
                      <span className={`tag ${has ? "has" : "none"}`}>
                        {has ? "Answered" : "No answer"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
            <footer>
              <button onClick={() => setPage("question")}>
                Back to questions
              </button>
              <span className="spacer" />
              <button className="primary" disabled={exam.busy} onClick={submit}>
                Submit assessment
              </button>
            </footer>
            <p className="rule">You can’t change answers after submitting.</p>
          </article>
        )}
      </div>
      {(live.hint || notice) && !hidden && (
        <p className="toast" role="alert">
          {live.hint && hints[live.hint] ? hints[live.hint] : notice}
        </p>
      )}
      {hidden && (
        <div className="cover" role="alert">
          <time>{clock(exam.remaining)}</time>
          {exam.busy ? (
            <>
              <h1>Handing in</h1>
              <p>Saving your answers and the last of the recording.</p>
            </>
          ) : cover === "focus" ? (
            <>
              <h1>Come back to the assessment</h1>
              <p>
                Your questions are hidden while another window is in front.
                Click here to continue. Time away is noted.
              </p>
            </>
          ) : cover === "display" ? (
            <>
              <h1>Unplug the other display</h1>
              <p>
                This assessment allows one display. Your questions come back as
                soon as it’s disconnected.
              </p>
            </>
          ) : (
            down && (
              <>
                <h1>
                  {down === "camera"
                    ? "Your camera stopped"
                    : down === "microphone"
                      ? "Your microphone stopped"
                      : "Screen recording stopped"}
                </h1>
                <p>
                  {live.error[down] ||
                    (down === "screen"
                      ? "Turn it back on to continue."
                      : "Plug it back in. We keep trying to reconnect.")}
                </p>
                <div className="row center">
                  <button
                    className="primary"
                    onClick={() =>
                      void (down === "camera"
                        ? capture.startCamera("")
                        : down === "microphone"
                          ? capture.startMicrophone("")
                          : capture.startScreen())
                    }
                  >
                    {down === "screen" ? "Turn it back on" : "Try again"}
                  </button>
                  {lostFor >= 45 && (
                    <button onClick={() => setExcused((e) => [...e, down])}>
                      Continue without it
                    </button>
                  )}
                </div>
                {lostFor >= 45 && (
                  <p>
                    Continuing without it is noted for your assessment managers.
                  </p>
                )}
              </>
            )
          )}
        </div>
      )}
      {help && (
        <Dialog title="Instructions" onClose={() => setHelp(false)}>
          <MathText
            text={
              view.assessment.instructions ||
              "Answer each question and submit before the timer runs out."
            }
          />
          <h3>What you may use</h3>
          <MathText
            text={
              view.assessment.resources ||
              "Nothing has been listed. Ask your assessment manager first."
            }
          />
          <h3>Keyboard</h3>
          <p>
            Press a letter to choose that option, and the left and right arrows
            to change question.
          </p>
          <div className="row">
            <button className="primary" onClick={() => setHelp(false)}>
              Back to the assessment
            </button>
            <button
              onClick={() => {
                setHelp(false);
                setLeave(true);
              }}
            >
              Leave without submitting
            </button>
          </div>
        </Dialog>
      )}
      {leave && !exam.busy && (
        <Dialog
          title="Leave without submitting?"
          onClose={() => setLeave(false)}
        >
          <p>
            The timer keeps running and recording stops. You can come back from
            the website until time runs out. After that, your saved answers are
            submitted for you.
          </p>
          <p>
            Your time away is noted for your assessment managers
            {policy.strikeLimit > 0 && ", and leaving counts as a violation"}.
          </p>
          <div className="row">
            <button className="primary" onClick={() => setLeave(false)}>
              Stay
            </button>
            <button className="danger" onClick={() => void exam.leave()}>
              Leave
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
