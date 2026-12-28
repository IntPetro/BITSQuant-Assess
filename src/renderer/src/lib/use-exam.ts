import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AttemptView,
  Draft,
  FinishReason,
  Policy,
} from "../../../shared/types";
import { capture } from "./capture";
export type SaveState = "saved" | "saving" | "waiting" | "failed";
const empty: Draft = { value: null, marked: false };
// Answers, saving, the clock and handing in. The screen itself only draws.
export function useExam(
  view: AttemptView,
  drafts: Record<string, Draft>,
  policy: Policy,
) {
  const [values, setValues] = useState<Record<string, Draft>>(() => ({
    ...Object.fromEntries(
      view.answers.map((a) => [
        a.question_id,
        { value: a.value, marked: a.marked },
      ]),
    ),
    ...drafts,
  }));
  const [saving, setSaving] = useState<SaveState>("saved"),
    [problem, setProblem] = useState(""),
    [remaining, setRemaining] = useState(() =>
      Math.ceil(
        (Date.parse(view.attempt.deadline) - Date.parse(view.serverNow)) / 1000,
      ),
    ),
    [leaving, setLeaving] = useState(false);
  const queue = useRef(new Map<string, Draft>()),
    revisions = useRef<Record<string, number>>(
      Object.fromEntries(view.answers.map((a) => [a.question_id, a.revision])),
    ),
    running = useRef<Promise<boolean> | null>(null),
    timer = useRef(0),
    sync = useRef({ server: 0, steady: 0, deadline: 0 }),
    over = useRef(false);
  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (running.current) return running.current;
    running.current = (async () => {
      while (queue.current.size) {
        const [questionId, draft] = queue.current.entries().next().value!;
        setSaving("saving");
        const result = await window.assess.save({
          questionId,
          ...draft,
          revision: revisions.current[questionId] || 0,
        });
        if (result.ok) {
          revisions.current[questionId] = result.revision;
          // Keep anything typed while this save was on its way.
          if (queue.current.get(questionId) === draft)
            queue.current.delete(questionId);
          continue;
        }
        // No reply, busy or broken server: keep trying. Otherwise say why.
        const retry = !result.status || result.status === 429;
        window.assess.keep(Object.fromEntries(queue.current));
        setSaving(retry ? "waiting" : "failed");
        setProblem(retry ? "" : result.message);
        timer.current = window.setTimeout(flush, retry ? 4000 : 15000);
        return false;
      }
      setSaving("saved");
      setProblem("");
      return true;
    })().finally(() => {
      running.current = null;
    });
    return running.current;
  }, []);
  const update = useCallback(
    (questionId: string, change: Partial<Draft>) => {
      if (over.current) return;
      setValues((all) => {
        const next = { ...(all[questionId] || empty), ...change };
        queue.current.set(questionId, next);
        return { ...all, [questionId]: next };
      });
      setSaving((s) => (s === "saved" ? "saving" : s));
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 500);
    },
    [flush],
  );
  const end = useCallback(async (reason: FinishReason) => {
    if (over.current) return;
    over.current = true;
    setLeaving(true);
    window.clearTimeout(timer.current);
    await capture.stop();
    window.assess.finish(reason);
  }, []);
  const submit = useCallback(async () => {
    setLeaving(true);
    if (running.current) await running.current;
    if (!(await flush())) {
      setLeaving(false);
      return "Some answers haven’t been saved yet, so nothing was submitted. Check your connection and try again. The timer is still running.";
    }
    const result = await window.assess.submit();
    if (!result.ok) {
      setLeaving(false);
      return result.message;
    }
    await end("submitted");
    return null;
  }, [flush, end]);
  // Unsent work from before a crash goes out first.
  useEffect(() => {
    for (const [id, draft] of Object.entries(drafts))
      queue.current.set(id, draft);
    if (queue.current.size) void flush();
  }, [drafts, flush]);
  useEffect(() => {
    capture.record(policy);
  }, [policy]);
  useEffect(() => window.assess.onEnded((r) => void end(r)), [end]);
  useEffect(() => {
    const set = (server: string, deadline: string) => {
      sync.current = {
        server: Date.parse(server),
        steady: performance.now(),
        deadline: Date.parse(deadline),
      };
    };
    set(view.serverNow, view.attempt.deadline);
    const off = window.assess.onSync((s) => set(s.serverNow, s.deadline));
    const interval = window.setInterval(async () => {
      const { server, steady, deadline } = sync.current;
      const left = Math.ceil(
        (deadline - server - (performance.now() - steady)) / 1000,
      );
      setRemaining(Math.max(0, left));
      // Push out the last keystrokes just before the server stops accepting.
      if (left <= 3 && queue.current.size) void flush();
      if (left > 0 || over.current) return;
      // The server hands in saved answers by itself; asking just makes it prompt.
      void window.assess.submit();
      void end("time");
    }, 250);
    return () => {
      off();
      window.clearInterval(interval);
    };
  }, [view, flush, end]);
  return useMemo(
    () => ({
      values,
      update,
      saving,
      problem,
      remaining,
      submit,
      leave: () => end("left"),
      flush,
      busy: leaving,
    }),
    [values, update, saving, problem, remaining, submit, end, flush, leaving],
  );
}
