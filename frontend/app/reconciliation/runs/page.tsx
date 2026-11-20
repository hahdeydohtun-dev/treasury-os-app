"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ReconciliationConfigurationOut, ReconciliationRunOut } from "@/lib/api-client";
import { describeFailure } from "@/lib/errors";
import { runSteps } from "@/lib/lifecycle";
import { accountLabel, EMPTY_SCOPE, Scope } from "@/lib/scope";
import { useAuthToken } from "@/lib/use-auth-token";
import { useScopeOptions } from "@/lib/use-scope-options";
import ReconciliationTabs from "@/components/ReconciliationTabs";
import RunStatusBadge from "@/components/RunStatusBadge";
import ScopeSelector from "@/components/ScopeSelector";

const STATUSES = ["DRAFT", "READY", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"];

// Creating a run and executing it are two separate actions. This page only CREATES; execution happens on the run's own page after a
// readiness review and an explicit confirmation. Nothing here runs matching.
export default function RunsWorkspacePage() {
  const token = useAuthToken();
  const options = useScopeOptions(token);
  const [scope, setScope] = useState<Scope>(EMPTY_SCOPE);
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [configId, setConfigId] = useState("");
  const [configs, setConfigs] = useState<ReconciliationConfigurationOut[]>([]);
  const [runs, setRuns] = useState<ReconciliationRunOut[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<ReconciliationRunOut | null>(null);

  const loadRuns = useCallback(() => {
    if (!token) return;
    setLoading(true);
    const params: Record<string, string> = {};
    if (scope.entityId) params.legal_entity_id = scope.entityId;
    if (scope.accountId) params.bank_account_id = scope.accountId;
    if (statusFilter) params.status_filter = statusFilter;
    api.listReconciliationRuns(token, params).then((r) => { setRuns(r); setError(null); })
      .catch((e) => setError(describeFailure(e, { action: "view reconciliation runs" }).message)).finally(() => setLoading(false));
  }, [token, scope.entityId, scope.accountId, statusFilter]);
  useEffect(loadRuns, [loadRuns]);

  useEffect(() => {
    if (!token || !scope.entityId) { setConfigs([]); setConfigId(""); return; }
    api.listReconciliationConfigurations(token, { legal_entity_id: scope.entityId }).then(setConfigs).catch(() => setConfigs([]));
    setConfigId("");
  }, [token, scope.entityId]);

  const account = options.accounts.find((a) => a.id === scope.accountId);
  const entity = options.entities.find((e) => e.id === scope.entityId);
  // Only configurations that can apply to this account and currency are offered; the backend still decides which one a run uses.
  const applicable = useMemo(() => configs.filter((c) =>
    c.is_current && c.is_active && (!c.bank_account_id || c.bank_account_id === scope.accountId) && (!c.currency_code || c.currency_code === account?.currency_code)),
  [configs, scope.accountId, account]);
  const chosenConfig = applicable.find((c) => c.id === configId);
  const periodProblem = periodStart && periodEnd && periodEnd < periodStart ? "The period end must not be before the period start." : null;
  const ready = !!scope.entityId && !!scope.accountId && !!periodStart && !!periodEnd && !periodProblem;
  const nameOf = (id: string) => options.entities.find((e) => e.id === id)?.name ?? "Entity";
  const acctOf = (id: string) => { const a = options.accounts.find((x) => x.id === id); return a ? accountLabel(a, options.banks) : "Bank account"; };

  async function create() {
    if (!token || !ready || creating) return;           // the guard here prevents a double submit; the backend still protects the data
    setCreating(true); setFormError(null); setCreated(null);
    try {
      const run = await api.createReconciliationRun(token, {
        legal_entity_id: scope.entityId, bank_account_id: scope.accountId, period_start: periodStart, period_end: periodEnd,
        ...(configId ? { configuration_id: configId } : {}),
      });
      setCreated(run);
      loadRuns();
    } catch (e) {
      setFormError(describeFailure(e, { action: "create a reconciliation run" }).message);
    } finally {
      setCreating(false);
    }
  }

  if (token === undefined) return null;
  if (token === null) return <p>Please <Link href="/login">sign in</Link> to manage reconciliation runs.</p>;

  return (
    <div>
      <h1>Reconciliation runs</h1>
      <p style={{ color: "var(--color-text-muted)" }}>
        A run reconciles one bank account over one period. <strong>Creating a run does not execute it</strong>: you review the run, then execute it explicitly
        on its own page.
      </p>
      <ReconciliationTabs active="runs" />

      <div className="card">
        <h2>1. Choose the scope</h2>
        {options.error && <p className="error-text">{options.error}</p>}
        <ScopeSelector options={options} scope={scope} onChange={setScope} show={{ currency: false }} required={{ entity: true, account: true }} />
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
          <label>Period start *<br /><input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} /></label>
          <label>Period end *<br /><input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} /></label>
          <label>Configuration<br />
            <select value={configId} disabled={!scope.entityId} onChange={(e) => setConfigId(e.target.value)}>
              <option value="">The system chooses (most specific applicable)</option>
              {applicable.map((c) => <option key={c.id} value={c.id}>
                v{c.version} · {c.bank_account_id ? "this account" : "entity-wide"} · amount ±{c.amount_tolerance_pct}% · date ±{c.date_tolerance_days}d</option>)}
            </select>
          </label>
        </div>
        {periodProblem && <p className="error-text">{periodProblem}</p>}
      </div>

      <div className="card">
        <h2>2. Review and create</h2>
        {!ready ? <p style={{ color: "var(--color-text-muted)" }}>Choose an entity, a bank account and a period to review the run.</p> : (
          <>
            <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 16px" }}>
              <dt>Entity</dt><dd>{entity?.name}</dd>
              <dt>Bank account</dt><dd>{account ? accountLabel(account, options.banks) : ""}</dd>
              <dt>Currency</dt><dd>{account?.currency_code}</dd>
              <dt>Period</dt><dd>{periodStart} to {periodEnd}</dd>
              <dt>Configuration</dt>
              <dd>{chosenConfig ? `v${chosenConfig.version}: amount ±${chosenConfig.amount_tolerance_pct}%, date ±${chosenConfig.date_tolerance_days} days` : "Chosen by the system when the run is created (most specific applicable configuration)"}</dd>
            </dl>
            <button className="btn-primary" disabled={creating} onClick={create}>{creating ? "Creating…" : "Create run (does not execute)"}</button>
          </>
        )}
        {formError && <p role="alert" className="error-text">{formError}</p>}
        {created && (
          <p role="status" style={{ color: "var(--color-accent)" }}>
            Run created with status <strong>{created.status}</strong>. It has not been executed.{" "}
            <Link href={`/reconciliation/runs/${created.id}`} style={{ color: "var(--color-accent)" }}>Open the run to review and execute it →</Link>
          </p>
        )}
      </div>

      <div className="card" style={{ overflowX: "auto" }}>
        <h2>Runs {!loading && <span style={{ color: "var(--color-text-muted)", fontWeight: 400 }}>({runs.length})</span>}</h2>
        <label>Status <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">Any</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
        {error && <p role="alert" className="error-text">{error}</p>}
        {loading ? <p>Loading…</p> : runs.length === 0 ? <p style={{ color: "var(--color-text-muted)" }}>No reconciliation runs match these filters.</p> : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr style={{ textAlign: "left", color: "var(--color-text-muted)" }}>
              <th style={{ padding: "6px 8px" }}>Entity / account</th><th>Period</th><th>Progress</th><th>Statement txns</th><th>Matched</th><th>Ambiguous</th><th>Unmatched</th><th /></tr></thead>
            <tbody>{runs.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid var(--color-border)" }}>
                <td style={{ padding: "6px 8px" }}>{nameOf(r.legal_entity_id)}<br /><span style={{ color: "var(--color-text-muted)", fontSize: 12 }}>{acctOf(r.bank_account_id)}</span></td>
                <td>{r.period_start} to {r.period_end}</td>
                <td><RunStatusBadge status={r.status} /> <span style={{ color: "var(--color-text-muted)", fontSize: 12 }}>{runSteps(r.status).map((s) => s.label).join(" › ")}</span></td>
                <td>{r.statement_transaction_count}</td><td>{r.matched_count}</td><td>{r.ambiguous_count}</td><td>{r.unmatched_count}</td>
                <td><Link href={`/reconciliation/runs/${r.id}`} style={{ color: "var(--color-accent)" }}>Open →</Link></td>
              </tr>))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
