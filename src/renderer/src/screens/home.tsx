import type { AppState } from "../../../shared/types";
import { Waves } from "../components/waves";
export function Home({ state }: { state: AppState }) {
  const phase = state.phase;
  const opening = phase.name === "opening";
  const error = phase.name === "home" ? phase.error : undefined;
  const pending = phase.name === "home" ? phase.pendingUploads : 0;
  return (
    <main className="home">
      <Waves />
      <div className="home-text">
        <h1>
          <span>BITSQuant</span>
          <br />
          <span>Assess</span>
        </h1>
        {opening ? (
          <p className="lede opening" role="status">
            Opening your assessment…
          </p>
        ) : (
          <>
            {error && (
              <p className="notice stop" role="alert">
                {error}
              </p>
            )}
            <p className="lede" data-quiet="">
              Assessments open from the club website. Go to yours, press Open
              BITSQuant Assess, and it appears here.
            </p>
            <div className="row" data-quiet="">
              <button
                className="primary"
                onClick={() => window.assess.openWebsite()}
              >
                Go to your assessments
              </button>
              <button onClick={() => window.assess.practice(true)}>
                Test this computer
              </button>
            </div>
            <p className="quiet" data-quiet="">
              Testing checks your camera, microphone and screen permissions.
              Nothing is recorded or sent.
            </p>
            {pending > 0 && (
              <p className="notice" role="status">
                Still uploading {pending} recordings from your last assessment.
                Keep the app open and stay online until this disappears.
              </p>
            )}
          </>
        )}
      </div>
      <footer>Quant Club, BITS Pilani. Version {state.version}</footer>
    </main>
  );
}
