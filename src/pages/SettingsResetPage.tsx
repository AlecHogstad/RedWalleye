import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { usePrompt } from "../components/ConfirmDialog";
import { useStore } from "../store/store";
import { getSyncDebug } from "../sync/sync";

const CONFIRM_WORD = "Reset";

export default function SettingsResetPage() {
  const { resetAll, resyncDevice, syncStatus } = useStore();
  const prompt = usePrompt();
  const navigate = useNavigate();
  const [resynced, setResynced] = useState(false);
  const [dbg, setDbg] = useState(getSyncDebug());
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => {
      setDbg(getSyncDebug());
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const scope =
    syncStatus === "local"
      ? "on this phone"
      : "for EVERYONE — every phone on the trip";

  const askReset = async () => {
    const typed = await prompt({
      title: "Reset all data?",
      message: `This wipes all scores, round starts, and edits ${scope} and restores the original teams, matchups and courses. This can't be undone.`,
      detail: `Type ${CONFIRM_WORD} to confirm.`,
      inputPlaceholder: CONFIRM_WORD,
      match: CONFIRM_WORD,
      confirmLabel: "Reset everything",
      cancelLabel: "Cancel",
    });
    if (typed != null) {
      resetAll();
      navigate("/");
    }
  };

  const refresh = () => {
    resyncDevice();
    setResynced(true);
    setTimeout(() => setResynced(false), 2500);
  };

  return (
    <>
      <div className="section" style={{ paddingBottom: 0 }}>
        <Link className="back-link" to="/settings">
          ← Settings
        </Link>
        <h1 className="headline page-title">Reset app data</h1>
      </div>

      {syncStatus !== "local" && (
        <section className="section" style={{ paddingTop: 8, paddingBottom: 0 }}>
          <div className="card">
            <p className="hint" style={{ margin: 0, padding: "14px 16px 0" }}>
              <strong>This phone looks out of sync?</strong> Pull the latest from
              the other phones. This only refreshes <em>this</em> device — it
              doesn't change anyone else's scores, so it's safe to tap mid-round.
            </p>
            <div style={{ padding: "14px 16px 16px" }}>
              <button className="btn" onClick={refresh}>
                {resynced ? "Refreshed ✓" : "Refresh from server"}
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="section" style={{ paddingTop: 12 }}>
        <div className="card">
          <p className="hint" style={{ margin: 0, padding: "14px 16px 0" }}>
            This wipes all scores, round starts, and edits {scope} and restores
            the original teams, matchups and courses. This can't be undone.
          </p>
          <div style={{ padding: "14px 16px 16px" }}>
            <button className="btn ghost danger" onClick={askReset}>
              Reset all data
            </button>
          </div>
        </div>
        <p className="hint" style={{ paddingTop: 10 }}>
          {syncStatus === "local"
            ? "Local mode — this only affects this phone."
            : "Synced mode — this clears the shared tournament for every phone."}
        </p>
        {syncStatus !== "local" && (
          <div
            className="card"
            style={{ marginTop: 14, padding: "12px 16px", fontSize: 13, lineHeight: 1.9 }}
          >
            <strong style={{ display: "block", marginBottom: 4 }}>Sync status</strong>
            <div style={{ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 12.5 }}>
              realtime&nbsp;&nbsp;{syncStatus === "online" ? "live" : "offline"}
              <br />
              live events&nbsp;&nbsp;{dbg.live}
              <br />
              last sync&nbsp;&nbsp;
              {dbg.lastFetchAt
                ? `${Math.max(0, Math.round((now - dbg.lastFetchAt) / 1000))}s ago · ${dbg.lastRows} rows`
                : "never"}
              <br />
              pending writes&nbsp;&nbsp;{dbg.pending}
              {dbg.pending > 0 && ` (${dbg.pendingKinds})`}
              <br />
              flushing&nbsp;&nbsp;{dbg.flushing ? "yes" : "no"}
              <br />
              mirror rows&nbsp;&nbsp;{dbg.mirror}
              <br />
              last error&nbsp;&nbsp;{dbg.lastError || "none"}
            </div>
          </div>
        )}
        <p className="hint center" style={{ paddingTop: 14, opacity: 0.7 }}>
          build {__BUILD_ID__}
        </p>
      </section>
    </>
  );
}
