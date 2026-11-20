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
import ScopeSelector from "@/components/ScopeSelector";

// Who is responsible for which exception, from the Stage 5F assignment report (recorded events, not inferred history). Assigning,
// reassigning and investigating happen on the item itself in Open items, where the backend checks the assignee is authorized for the
// entity and keeps the full assignment history.
export default function AssignmentsPage() {
  const token = useAuthToken();
  const options = useScopeOptions(token);
  const [scope, setScope] = useState<Scope>(EMPTY_SCOPE);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (scope.entityId) q.set("legal_entity_id", scope.entityId);
    if (scope.accountId) q.set("bank_account_id", scope.accountId);
    if (scope.currency) q.set("currency_code", scope.currency);
    return q.toString();
  }, [scope.entityId, scope.accountId, scope.currency]);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    api.getReconciliationReport(token, "assignment", query).then((r) => { setReport(r); setError(null); })
      .catch((e) => { setReport(null); setError(describeFailure(e, { action: "view assignments" }).message); }).finally(() => setLoading(false));
  }, [token, query]);

  if (token === undefined) return null;
  if (token === null) return <p>Please <Link href="/login">sign in</Link> to view assignments.</p>;
  const table = (key: string) => report?.tables.find((t) => t.key === key);

  return (
    <div>
      <h1>Assignments and investigation</h1>
      <p style={{ color: "var(--color-text-muted)" }}>
        Responsibility for open exceptions. To assign or reassign an item, add investigation notes, or resolve and close it, open it in{" "}
        <Link href="/reconciliation/open-items" style={{ color: "var(--color-accent)" }}>Open items</Link>; every action there keeps its full history.
      </p>
      <ReconciliationTabs active="assignments" />
      <div className="card"><ScopeSelector options={options} scope={scope} onChange={setScope} show={{ bank: false }} /></div>
      {error && <p role="alert" className="error-text">{error}</p>}
      {loading && <p>Loading…</p>}
      {report && (
        <>
          <KpiGrid kpis={report.kpis} />
          <p style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <Link href="/reconciliation/open-items?unassigned=1" style={{ color: "var(--color-accent)" }}>Work the unassigned items →</Link>
            <Link href="/reconciliation/open-items" style={{ color: "var(--color-accent)" }}>All open items →</Link>
          </p>
          {table("by_assignee") && <DataTable table={table("by_assignee")!} empty="No exceptions in scope." />}
          {table("oldest") && <DataTable table={table("oldest")!} empty="No outstanding items." />}
          {table("no_activity") && <DataTable table={table("no_activity")!} empty="Every outstanding item has investigation activity." />}
          {table("resolution") && <DataTable table={table("resolution")!} />}
          {report.notes.map((n, i) => <p key={i} style={{ color: "var(--color-text-muted)" }}>{n}</p>)}
        </>
      )}
    </div>
  );
}
