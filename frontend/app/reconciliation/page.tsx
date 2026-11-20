"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, ReportResult } from "@/lib/api-client";
import { describeFailure } from "@/lib/errors";
import { EMPTY_SCOPE, Scope } from "@/lib/scope";
import { useAuthToken } from "@/lib/use-auth-token";
import { useScopeOptions } from "@/lib/use-scope-options";
import { DataTable, KpiGrid } from "@/components/ReportBlocks";
import ReconciliationTabs from "@/components/ReconciliationTabs";
import RunStatusBadge from "@/components/RunStatusBadge";
import ScopeSelector from "@/components/ScopeSelector";

const RUN_STATUSES = ["DRAFT", "READY", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"];

interface Loaded { data: ReportResult | null; error: string | null; loading: boolean }

// Every figure on this page comes from an authorized backend report endpoint (Stage 5F). The page lays them out and filters what is
// DISPLAYED; it adds up nothing and never presents an account as reconciled unless the backend says so (NOT YET RECONCILED is shown as is).
function useReport(token: string | null | undefined, name: string, query: string): Loaded {
  const [state, setState] = useState<Loaded>({ data: null, error: null, loading: true });
  useEffect(() => {
    if (!token) return;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api.getReconciliationReport(token, name, query)
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((e) => live && setState({ data: null, error: describeFailure(e, { action: "view this report" }).message, loading: false }));
    return () => { live = false; };
  }, [token, name, query]);
  return state;
}

export default function ReconciliationOverviewPage() {
  const token = useAuthToken();
  const options = useScopeOptions(token);
  const [scope, setScope] = useState<Scope>(EMPTY_SCOPE);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [runStatus, setRunStatus] = useState("");
  const [accountState, setAccountState] = useState("");
  const [onlyExceptions, setOnlyExceptions] = useState(false);

  const base = useMemo(() => {
    const q = new URLSearchParams();
    if (scope.entityId) q.set("legal_entity_id", scope.entityId);
    if (scope.accountId) q.set("bank_account_id", scope.accountId);
    if (scope.currency) q.set("currency_code", scope.currency);
    if (dateFrom) q.set("date_from", dateFrom);
    if (dateTo) q.set("date_to", dateTo);
    return q;
  }, [scope.entityId, scope.accountId, scope.currency, dateFrom, dateTo]);
  const qs = (extra: Record<string, string> = {}) => { const q = new URLSearchParams(base); Object.entries(extra).forEach(([k, v]) => v && q.set(k, v)); return q.toString(); };

  const overview = useReport(token, "overview", qs());
  const performance = useReport(token, "matching-performance", qs());
  const accounts = useReport(token, "bank-accounts", qs({ page_size: "200" }));
  const ageing = useReport(token, "ageing", qs());
  const assignment = useReport(token, "assignment", qs());
  const runs = useReport(token, "run-summary", qs({ page_size: "5", run_status: runStatus }));

  if (token === undefined) return null;
  if (token === null) return <p>Please <Link href="/login">sign in</Link> to use the reconciliation workspace.</p>;

  const table = (r: Loaded, key: string) => r.data?.tables.find((t) => t.key === key);
  const unmatched = (side: string) => table(performance, "buckets")?.rows.find((r) => r["side"] === side)?.["unmatched"];
  const accountsTable = table(accounts, "accounts");
  const shownAccounts = accountsTable ? {
    ...accountsTable,
    rows: accountsTable.rows.filter((r) => (!accountState || r["state"] === accountState) && (!onlyExceptions || Number(r["outstanding"] ?? 0) > 0)),
  } : null;
  const latestCompleted = (accountsTable?.rows ?? []).map((r) => r["latest_completed"]).filter((d): d is string => typeof d === "string").sort().at(-1);
  const anyReconciled = (accountsTable?.rows ?? []).some((r) => r["state"] === "Reconciled");
  const failed = [overview, performance, accounts, ageing, assignment, runs].find((r) => r.error)?.error;

  return (
    <div>
      <h1>Reconciliation overview</h1>
      <p style={{ color: "var(--color-text-muted)" }}>
        Where reconciliation stands across the entities, bank accounts and currencies you can see. Figures are calculated by the system. Accepted
        matches, proposals awaiting a decision, unmatched transactions and exceptions are counted separately and are never added together.
      </p>
      <ReconciliationTabs active="overview" />

      <div className="card">
        <ScopeSelector options={options} scope={scope} onChange={setScope} />
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8, alignItems: "end" }}>
          <label>Period from<br /><input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} /></label>
          <label>Period to<br /><input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} /></label>
          <label>Run status<br /><select value={runStatus} onChange={(e) => setRunStatus(e.target.value)}><option value="">Any</option>{RUN_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Account status<br />
            <select value={accountState} onChange={(e) => setAccountState(e.target.value)}>
              <option value="">Any</option><option value="Reconciled">Reconciled</option><option value="NOT YET RECONCILED">NOT YET RECONCILED</option></select></label>
        </div>
        <p style={{ color: "var(--color-text-muted)", fontSize: 12 }}>
          With no dates the system uses the last 30 days. Group and bank narrow the entity and account choices; the reports filter by entity, account and currency.
        </p>
      </div>
      {failed && <p role="alert" className="error-text">{failed}</p>}

      <h2>Headline figures</h2>
      {overview.loading ? <p>Loading…</p> : overview.data ? (
        <>
          <KpiGrid kpis={overview.data.kpis} />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
            <div className="card" style={{ minWidth: 160 }}><div style={{ color: "var(--color-text-muted)", fontSize: 12 }}>Unmatched bank transactions</div><div style={{ fontSize: 24, fontWeight: 700 }}>{unmatched("Bank statement rows") === undefined ? "n/a" : String(unmatched("Bank statement rows"))}</div></div>
            <div className="card" style={{ minWidth: 160 }}><div style={{ color: "var(--color-text-muted)", fontSize: 12 }}>Unmatched ledger transactions</div><div style={{ fontSize: 24, fontWeight: 700 }}>{unmatched("Ledger rows") === undefined ? "n/a" : String(unmatched("Ledger rows"))}</div></div>
            <div className="card" style={{ minWidth: 160 }}><div style={{ color: "var(--color-text-muted)", fontSize: 12 }}>Latest completed reconciliation</div><div style={{ fontSize: 24, fontWeight: 700 }}>{latestCompleted ?? (anyReconciled ? "Date not reported" : "None yet")}</div></div>
          </div>
        </>
      ) : null}

      <label style={{ display: "block", margin: "12px 0 4px" }}><input type="checkbox" checked={onlyExceptions} onChange={(e) => setOnlyExceptions(e.target.checked)} /> Show only accounts with open exceptions</label>
      {accounts.loading ? <p>Loading…</p> : shownAccounts ? (
        <DataTable table={shownAccounts} empty="No bank accounts match these filters." hrefFor={() => null} />
      ) : null}
      {shownAccounts && shownAccounts.rows.length > 0 && (
        <p style={{ fontSize: 13 }}>Open an account&apos;s exceptions: {shownAccounts.rows.slice(0, 12).map((r) => (
          <Link key={String(r["id"])} href={`/reconciliation/open-items?account=${r["id"]}`} style={{ color: "var(--color-accent)", marginRight: 12 }}>{String(r["account"])} ({String(r["entity"])})</Link>))}</p>)}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))", gap: 16 }}>
        {table(ageing, "bands") && <DataTable table={table(ageing, "bands")!} />}
        {table(assignment, "by_assignee") && <DataTable table={table(assignment, "by_assignee")!} />}
      </div>

      <div className="card" style={{ overflowX: "auto" }}>
        <h2>Recent reconciliation runs</h2>
        {runs.loading ? <p>Loading…</p> : !table(runs, "runs")?.rows.length ? <p style={{ color: "var(--color-text-muted)" }}>No runs in this period. <Link href="/reconciliation/runs" style={{ color: "var(--color-accent)" }}>Create one →</Link></p> : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr style={{ textAlign: "left", color: "var(--color-text-muted)" }}><th style={{ padding: "6px 8px" }}>Run</th><th>Entity</th><th>Account</th><th>Period</th><th>Status</th><th>Accepted (bank/ledger)</th><th>Pending proposals</th><th>Open exceptions</th><th /></tr></thead>
            <tbody>{table(runs, "runs")!.rows.map((r) => (
              <tr key={String(r["id"])} style={{ borderTop: "1px solid var(--color-border)" }}>
                <td style={{ padding: "6px 8px" }}>{String(r["reference"])}</td><td>{String(r["entity"])}</td><td>{String(r["bank_account"])}</td><td>{String(r["period"])}</td>
                <td><RunStatusBadge status={String(r["status"])} /></td><td>{String(r["accepted_bank"])} / {String(r["accepted_ledger"])}</td><td>{String(r["pending_proposals"])}</td><td>{String(r["exceptions_open"])}</td>
                <td><Link href={`/reconciliation/runs/${r["id"]}`} style={{ color: "var(--color-accent)" }}>Open →</Link></td></tr>))}</tbody>
          </table>)}
      </div>
    </div>
  );
}
