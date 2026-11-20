"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ReconciliationConfigurationOut, ReconciliationRunOut } from "@/lib/api-client";
import { describeFailure } from "@/lib/errors";
import { runCanCancel, runCanExecute, runIsTerminal, runSteps } from "@/lib/lifecycle";
import { accountLabel } from "@/lib/scope";
import { useAuthToken } from "@/lib/use-auth-token";
import { useScopeOptions } from "@/lib/use-scope-options";
import ConfirmDialog from "@/components/ConfirmDialog";
import ReconciliationTabs from "@/components/ReconciliationTabs";
import RunStatusBadge from "@/components/RunStatusBadge";

const STEP_COLOUR = { done: "#15803d", current: "#0369a1", pending: "#64748b", failed: "#b91c1c", stopped: "#b45309" } as const;

export default function RunDetailPage() {
  const token = useAuthToken();
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const options = useScopeOptions(token);
  const [run, setRun] = useState<ReconciliationRunOut | null>(null);
  const [config, setConfig] = useState<ReconciliationConfigurationOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [dialog, setDialog] = useState<"execute" | "cancel" | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [eligible, setEligible] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(() => {
    if (!token || !id) return;
    api.getReconciliationRun(token, id)
      .then((r) => { setRun(r); setError(null); setUpdatedAt(new Date()); })
      .catch((e) => { setRun(null); setError(describeFailure(e, { action: "view this run" }).message); })
      .finally(() => setLoaded(true));
  }, [token, id]);
  useEffect(load, [load]);

  useEffect(() => {
    if (!token || !run?.configuration_id) { setConfig(null); return; }
    api.listReconciliationConfigurations(token, { legal_entity_id: run.legal_entity_id })
      .then((all) => setConfig(all.find((c) => c.id === run.configuration_id) ?? null)).catch(() => setConfig(null));
  }, [token, run?.configuration_id, run?.legal_entity_id]);

  // Readiness before execution: a run's own counters are only filled in DURING execution, so they say nothing yet. What the backend can say
  // beforehand is the reconciliation report's count of eligible transactions for this account and period.
  useEffect(() => {
    setEligible(null);
    if (!token || !run || !["DRAFT", "READY"].includes(run.status)) return;
    const q = new URLSearchParams({ bank_account_id: run.bank_account_id, date_from: run.period_start, date_to: run.period_end, page_size: "1" });
    api.getReconciliationReport(token, "bank-accounts", q.toString())
      .then((r) => { const v = r.tables[0]?.rows[0]?.["eligible"]; setEligible(v === undefined || v === null ? null : String(v)); })
      .catch(() => setEligible(null));
  }, [token, run?.status, run?.bank_account_id, run?.period_start, run?.period_end]);

  // Monitor execution: while the backend reports RUNNING, refresh every few seconds. The status shown is always the backend's.
  useEffect(() => {
    if (run?.status !== "RUNNING") return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [run?.status, load]);

  async function confirm(kind: "execute" | "cancel") {
    if (!token || !id || inFlight.current) return;      // a second click while a request is in flight is ignored
    inFlight.current = true; setBusy(true); setDialogError(null);
    try {
      const updated = kind === "execute" ? await api.executeReconciliationRun(token, id) : await api.cancelReconciliationRun(token, id);
      setRun(updated); setUpdatedAt(new Date()); setDialog(null);
      setNotice(kind === "execute"
        ? (updated.status === "COMPLETED" ? "The run completed. Review its proposals and exceptions below." : `The run finished with status ${updated.status}.`)
        : "The run was cancelled. No matching was performed.");
    } catch (e) {
      const failure = describeFailure(e, { action: kind === "execute" ? "execute this run" : "cancel this run" });
      setDialogError(failure.message);
      if (failure.refresh) load();                       // e.g. already executed elsewhere: show the real status behind the message
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  if (token === undefined || !id) return null;
  if (token === null) return <p>Please <Link href="/login">sign in</Link> to view this run.</p>;
  const entity = run && options.entities.find((e) => e.id === run.legal_entity_id)?.name;
  const account = run && options.accounts.find((a) => a.id === run.bank_account_id);
  const summary = run ? [
    { label: "Entity", value: entity ?? "—" }, { label: "Bank account", value: account ? accountLabel(account, options.banks) : "—" },
    { label: "Currency", value: account?.currency_code ?? "—" }, { label: "Period", value: `${run.period_start} to ${run.period_end}` },
    { label: "Configuration", value: config ? `v${config.version}: amount ±${config.amount_tolerance_pct}%, date ±${config.date_tolerance_days} days` : (run.configuration_id ? "Recorded on the run" : "None recorded") },
  ] : [];

  return (
    <div>
      <h1>Reconciliation run</h1>
      <p><Link href="/reconciliation/runs" style={{ color: "var(--color-accent)" }}>← All runs</Link></p>
      <ReconciliationTabs active="runs" />
      {error && <p role="alert" className="error-text">{error}</p>}
      {notice && <p role="status" style={{ color: "var(--color-accent)" }}>{notice}</p>}
      {!loaded && <p>Loading…</p>}
      {run && (
        <>
          <div className="card">
            <h2>Lifecycle <RunStatusBadge status={run.status} /></h2>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {runSteps(run.status).map((s) => (
                <span key={s.key} className="badge" style={{ background: STEP_COLOUR[s.state], color: "#fff" }}>{s.label}</span>
              ))}
            </div>
            <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 16px", marginTop: 12 }}>
              {summary.map((r) => (<div key={r.label} style={{ display: "contents" }}><dt style={{ color: "var(--color-text-muted)" }}>{r.label}</dt><dd style={{ margin: 0 }}>{r.value}</dd></div>))}
            </dl>
            <p style={{ color: "var(--color-text-muted)", fontSize: 12 }}>
              {updatedAt ? `Status from the server at ${updatedAt.toLocaleTimeString()}. ` : ""}
              <button className="btn-secondary" onClick={load}>Refresh</button>{run.status === "RUNNING" && " Refreshing automatically while the run is executing."}
            </p>
          </div>

          <div className="card">
            <h2>Readiness</h2>
            {run.status === "READY" && (
              <>
                <p>The run is <strong>READY</strong> and has not been executed, so it has no matching figures yet.
                  {eligible !== null && <> For this account and period the reconciliation report shows <strong>{eligible}</strong> eligible transaction(s).</>}</p>
                {eligible === "0" && (
                  <p style={{ color: "var(--color-warning)" }}>The report shows no eligible transactions for this period, so executing would have nothing to match.{" "}
                    <Link href="/reconciliation/imports" style={{ color: "var(--color-accent)" }}>Import a statement first →</Link></p>)}
              </>
            )}
            {run.status === "DRAFT" && <p>The run is a <strong>DRAFT</strong> and cannot be executed until the backend marks it READY.</p>}
            {run.status === "RUNNING" && <p>The run is executing. This page refreshes automatically.</p>}
            {run.status === "FAILED" && <p role="alert" className="error-text">The run failed{run.failure_reason ? `: ${run.failure_reason}` : "."} Create a new run once the cause is fixed.</p>}
            {run.status === "CANCELLED" && <p>The run was cancelled before it executed. Nothing was matched.</p>}
            {run.status === "COMPLETED" && <p>The run completed{run.completed_at ? ` at ${new Date(run.completed_at).toLocaleString()}` : ""}. A run cannot be executed twice.</p>}
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn-primary" disabled={!runCanExecute(run.status) || busy} onClick={() => { setDialogError(null); setDialog("execute"); }}>Execute run…</button>
              <button className="btn-secondary" disabled={!runCanCancel(run.status) || busy} onClick={() => { setDialogError(null); setDialog("cancel"); }}>Cancel run…</button>
            </div>
            {!runCanExecute(run.status) && !runIsTerminal(run.status) && <p style={{ color: "var(--color-text-muted)", fontSize: 12 }}>Only a READY run can be executed.</p>}
          </div>

          {run.status !== "DRAFT" && run.status !== "READY" && run.status !== "CANCELLED" && (
            <div className="card">
              <h2>Results</h2>
              <p style={{ color: "var(--color-text-muted)", fontSize: 13 }}>Counts reported by the matching engine{run.matching_rule_version ? ` (rule ${run.matching_rule_version})` : ""}. Suggestions are not reconciliations until a person accepts them.</p>
              <table style={{ borderCollapse: "collapse" }}><tbody>
                {([["Statement transactions", run.statement_transaction_count], ["Eligible ledger transactions", run.eligible_transaction_count], ["Candidates considered", run.candidate_count],
                   ["Suggestions", run.suggestion_count], ["Matched (one-to-one)", run.matched_count], ["Ambiguous (one-to-one)", run.ambiguous_count],
                   ["Unmatched", run.unmatched_count], ["Advanced groups", run.advanced_match_count], ["Ambiguous groups", run.ambiguous_advanced_count]] as [string, number][]).map(([k, v]) => (
                  <tr key={k}><td style={{ padding: "3px 16px 3px 0", color: "var(--color-text-muted)" }}>{k}</td><td>{v}</td></tr>))}
              </tbody></table>
              <p style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                <Link href={`/reconciliation/match-review?run=${run.id}`} style={{ color: "var(--color-accent)" }}>Review this run&apos;s proposals →</Link>
                <Link href={`/reconciliation/open-items?run=${run.id}`} style={{ color: "var(--color-accent)" }}>Investigate this run&apos;s exceptions →</Link>
                <Link href="/reconciliation/reports" style={{ color: "var(--color-accent)" }}>Run summary report →</Link>
              </p>
            </div>
          )}
        </>
      )}

      <ConfirmDialog open={dialog === "execute"} title="Execute this reconciliation run?" confirmLabel="Execute run" busy={busy} error={dialogError}
                     summary={summary} onConfirm={() => confirm("execute")} onCancel={() => setDialog(null)}>
        <p>Execution runs the matching engine for this scope. It creates <strong>proposals and exceptions only</strong>: nothing is accepted automatically and no ledger or bank record is changed.</p>
      </ConfirmDialog>
      <ConfirmDialog open={dialog === "cancel"} title="Cancel this reconciliation run?" confirmLabel="Cancel run" cancelLabel="Keep run" tone="danger" busy={busy} error={dialogError}
                     summary={summary} onConfirm={() => confirm("cancel")} onCancel={() => setDialog(null)}>
        <p>A cancelled run is final. No matching will be performed for it.</p>
      </ConfirmDialog>
    </div>
  );
}
