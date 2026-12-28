import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AppState } from "../../shared/types";
import { Home } from "./screens/home";
import { BriefScreen } from "./screens/brief";
import { Setup } from "./screens/setup";
import { Exam } from "./screens/exam";
import { Finished } from "./screens/finished";
import { capture } from "./lib/capture";
import "./style.css";
function App() {
  const [state, setState] = useState<AppState | null>(null),
    [agreed, setAgreed] = useState("");
  useEffect(() => {
    const off = window.assess.onState(setState);
    void window.assess.getState().then(setState);
    return off;
  }, []);
  if (!state) return null;
  const { phase } = state;
  const visit = phase.name === "ready" ? phase.brief.serverNow : "";
  return (
    <>
      {state.testServer && (
        <p className="test-server">Test server: {state.testServer}</p>
      )}
      {phase.name === "practice" ? (
        <Setup brief={null} platform={state.platform} />
      ) : phase.name === "ready" ? (
        agreed === visit ? (
          <Setup key={visit} brief={phase.brief} platform={state.platform} />
        ) : (
          <BriefScreen brief={phase.brief} onAgree={() => setAgreed(visit)} />
        )
      ) : phase.name === "exam" ? (
        <Exam brief={phase.brief} view={phase.view} drafts={phase.drafts} />
      ) : phase.name === "finished" ? (
        <Finished title={phase.title} reason={phase.reason} />
      ) : (
        <Home state={state} />
      )}
    </>
  );
}
// A failed drawing must never leave recording devices running unseen.
window.addEventListener("pagehide", () => capture.release());
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
