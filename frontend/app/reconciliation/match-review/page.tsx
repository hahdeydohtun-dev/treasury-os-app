"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdaptiveExplanation as Explanation, api, MatchProposalDetail, MatchProposalRow } from "@/lib/api-client";
import { describeFailure } from "@/lib/errors";
import { useAuthToken } from "@/lib/use-auth-token";
import { useScopeOptions } from "@/lib/use-scope-options";
import AdaptiveExplanation from "@/components/AdaptiveExplanation";
import ConfirmDialog from "@/components/ConfirmDialog";
import ReconciliationTabs from "@/components/ReconciliationTabs";

// PENDING = proposed by the engine, awaiting a decision (NOT reconciled). ACCEPTED = explicitly accepted.
// REJECTED = explicitly rejected; its transactions were returned to the Exceptions queue.
const STATUS_STYLE: Record<string, { label: string; colour: string }> = {
  PENDING: { label: "Proposed – awaiting decision", colour: "#0369a1" },
  ACCEPTED: { label: "Accepted", colour: "#15803d" },
  REJECTED: { label: "Rejected – exceptions raised", colour: "#b91c1c" },
};
const VIEWS: { label: string; statuses: string[] }[] = [
  { label: "Awaiting decision", statuses: ["PENDING"] },
  { label: "Accepted", statuses: ["ACCEPTED"] },
  { label: "Rejected", statuses: ["REJECTED"] },
  { label: "All decided", statuses: ["ACCEPTED", "REJECTED"] },
];

function StatusBadge({ status }: { status: string }) {
  const s = STATUS_STYLE[status] ?? { label: status, colour: "#64748b" };
  return <span className="badge" style={{ background: s.colour, color: "#fff" }}>{s.label}</span>;
}

const money = (amount: string, currency: string) => `${Number(amount).toLocaleString()} ${currency}`;

// The six proposal types the backend produces. One-to-one suggestions come from Stage 5C; the rest are Stage 5D groups.
const TYPES: { value: string; label: string }[] = [
  { value: "", label: "All types" }, { value: "SUGGESTION", label: "One-to-one" }, { value: "ONE_TO_MANY", label: "One-to-many" },
  { value: "MANY_TO_ONE", label: "Many-to-one" }, { value: "BATCH", label: "Batch payment" }, { value: "INTERNAL_TRANSFER", label: "Internal transfer" },
  { value: "FX_MATCH", label: "FX-aware match" },
];

export default function MatchReviewPage() {
  const token = useAuthToken();
  const options = useScopeOptions(token);
  const [entityFilter, setEntityFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [runFilter, setRunFilter] = useState("");
  const [confirm, setConfirm] = useState<"accept" | "reject" | null>(null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<MatchProposalRow[]>([]);
  const [viewIndex, setViewIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ kind: string; id: string } | null>(null);
  const [detail, setDetail] = useState<MatchProposalDetail | null>(null);
  const [reason, setReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [ranking, setRanking] = useState<"default" | "recommendation">("default");
  const [explanation, setExplanation] = useState<Explanation | null>(null);

  // Cross-links from a run (?run=<id>) open this queue already filtered to that run.
  useEffect(() => { const run = new URLSearchParams(window.location.search).get("run"); if (run) setRunFilter(run); }, []);

  const load = useCallback(() => {
    if (!token) return;
    setError(null);
    const isGroup = typeFilter !== "" && typeFilter !== "SUGGESTION";
    api.listMatchProposals(token, VIEWS[viewIndex].statuses, ranking === "recommendation" ? "recommendation" : undefined, {
      run_id: runFilter, legal_entity_id: entityFilter, kind: typeFilter === "SUGGESTION" ? "SUGGESTION" : isGroup ? "GROUP" : "",
      relationship_type: isGroup ? typeFilter : "",
    })
      .then(setRows)
      .catch((err) => setError(describeFailure(err, { action: "view match proposals" }).message));
  }, [token, viewIndex, ranking, entityFilter, typeFilter, runFilter]);
  useEffect(load, [load]);

  // Stage 5G: the adaptive explanation (if one was recorded) for the selected one-to-one suggestion. Read-only.
  useEffect(() => {
    setExplanation(null);
    if (!token || !selected || selected.kind !== "SUGGESTION") return;
    api.getAdaptiveExplanations(token, [selected.id]).then((r) => setExplanation(r.explanations[selected.id] ?? null)).catch(() => setExplanation(null));
  }, [token, selected]);

  const loadDetail = useCallback((kind: string, id: string) => {
    if (!token) return;
    api.getMatchProposal(token, kind, id).then(setDetail)
      .catch((err) => setActionError(describeFailure(err, { action: "view this proposal" }).message));
  }, [token]);

  function select(row: MatchProposalRow) {
    setSelected({ kind: row.kind, id: row.id });
    setActionError(null);
    setNotice(null);
    setReason("");
    loadDetail(row.kind, row.id);
  }

  // Accept / reject always goes through the backend, which re-checks eligibility and accepted-claim uniqueness. A 409 means the data changed
  // elsewhere (for example a transaction was accepted in another match): the message says so and the affected proposal is reloaded.
  async function decide(action: "accept" | "reject") {
    if (!token || !selected || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = await api.decideMatchProposal(token, selected.kind, selected.id, action, reason);
      setNotice(result.already_decided
        ? "That decision had already been recorded; nothing changed."
        : action === "accept"
          ? "Accepted. This match is now reconciled; no ledger or bank record was changed."
          : "Rejected. The transactions it covered are back in the Exceptions queue for investigation.");
      setReason("");
    } catch (err) {
      const failure = describeFailure(err, {
        action: action === "accept" ? "accept this match" : "reject this proposal",
        conflict: action === "accept"
          ? "This match could not be accepted: one of its transactions may already have been accepted in another match, or the proposal changed. The latest state has been reloaded."
          : "This proposal changed while you were deciding. The latest state has been reloaded.",
      });
      setActionError(failure.message);
    } finally {
      setConfirm(null);
      setBusy(false);
      loadDetail(selected.kind, selected.id);          // always show the backend's real state afterwards, success or not
      load();
      setRefreshKey((k) => k + 1);
    }
  }

  const canDecide = detail?.status === "PENDING" && !detail.not_decidable_reason;

  return (
    <div>
      <h1>Match review</h1>
      <p style={{ color: "var(--color-text-muted)" }}>
        Matches proposed by the reconciliation engine. A proposal is <strong>not</strong> a reconciliation until you accept it,
        however high its confidence. Accepting or rejecting records a decision only; it never posts or changes a ledger or bank
        record. Ambiguous and weak-evidence matches are exceptions and live in the other tab.{" "}
        <Link href="/reconciliation/runs" style={{ color: "var(--color-accent)" }}>Runs</Link>
      </p>
      <ReconciliationTabs active="review" refreshKey={refreshKey} />
      <ConfirmDialog
        open={confirm !== null} busy={busy} tone={confirm === "reject" ? "danger" : "default"} onCancel={() => setConfirm(null)} onConfirm={() => confirm && decide(confirm)}
        title={confirm === "accept" ? "Accept this match?" : "Reject this proposal?"} confirmLabel={confirm === "accept" ? "Accept match" : "Reject proposal"}
        summary={detail ? [
          { label: "Proposal", value: detail.label.replace(/_/g, " ").toLowerCase() }, { label: "Status", value: detail.status },
          { label: "Bank transactions", value: detail.bank_transactions.length }, { label: "Ledger transactions", value: detail.ledger_transactions.length },
          ...(reason.trim() ? [{ label: "Reason", value: reason.trim() }] : [])] : []}>
        <p>{confirm === "accept"
          ? "Accepting records your decision and claims these transactions for this match. It never posts or changes a ledger or bank record. The backend re-checks that every transaction is still eligible."
          : "Rejecting returns the transactions to the unmatched pool and raises exceptions for investigation. It cannot be undone."}</p>
      </ConfirmDialog>

      <div className="card" style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap" }}>
        <label>Entity<br />
          <select value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)}>
            <option value="">All authorized</option>{options.entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label>Proposal type<br />
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        {runFilter && <span className="badge">Run {runFilter.slice(0, 8)}… <button className="btn-secondary" onClick={() => setRunFilter("")}>Clear</button></span>}
        <label>Show<br />
          <select value={viewIndex} onChange={(e) => setViewIndex(Number(e.target.value))}>
            {VIEWS.map((v, i) => <option key={v.label} value={i}>{v.label}</option>)}
          </select>
        </label>
        <label>Order by<br />
          <select value={ranking} onChange={(e) => setRanking(e.target.value as "default" | "recommendation")}>
            <option value="default">Oldest first (default)</option>
            <option value="recommendation">Adaptive recommendation (highest first)</option>
          </select>
        </label>
        <span style={{ color: "var(--color-text-muted)", fontSize: 12, maxWidth: 360 }}>
          Ordering only prioritises the queue. Adaptive scores are suggestions and never accept, reject or change a proposal.
        </span>
      </div>
      {error && <p style={{ color: "var(--color-danger)" }}>{error}</p>}

      <div style={{ display: "grid", gridTemplateColumns: selected ? "1.1fr 1fr" : "1fr", gap: 16, alignItems: "start" }}>
        <div className="card">
          <h2>{VIEWS[viewIndex].label} <span style={{ color: "var(--color-text-muted)", fontWeight: 400 }}>({rows.length})</span></h2>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", color: "var(--color-text-muted)" }}>
                <th style={{ padding: "6px 8px" }}>Proposal</th><th style={{ padding: "6px 8px" }}>Status</th>
                <th style={{ padding: "6px 8px" }}>Amount</th><th style={{ padding: "6px 8px" }}>Confidence</th>
                {ranking === "recommendation" && <th style={{ padding: "6px 8px" }}>Recommendation</th>}
                <th style={{ padding: "6px 8px" }}>Reference</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.kind}-${r.id}`} onClick={() => select(r)}
                    style={{ cursor: "pointer", background: r.id === selected?.id ? "var(--color-surface-alt, rgba(120,120,255,.12))" : undefined }}>
                  <td style={{ padding: "6px 8px" }}>{r.label.replace(/_/g, " ").toLowerCase()}{r.kind === "GROUP" ? ` (${r.member_count} txns)` : ""}</td>
                  <td style={{ padding: "6px 8px" }}><StatusBadge status={r.status} /></td>
                  <td style={{ padding: "6px 8px" }}>{money(r.amount, r.currency_code)}</td>
                  <td style={{ padding: "6px 8px" }}>{r.confidence ? Number(r.confidence).toFixed(0) : "–"}</td>
                  {ranking === "recommendation" && <td style={{ padding: "6px 8px" }}>{r.recommendation_score ?? "–"}</td>}
                  <td style={{ padding: "6px 8px" }}>{r.bank_reference ?? r.ledger_reference ?? "–"}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={ranking === "recommendation" ? 6 : 5} style={{ padding: "12px 8px", color: "var(--color-text-muted)" }}>
                  {viewIndex === 0 ? "No proposals are waiting for a decision." : "Nothing here."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>

        {selected && detail && (
          <div className="card">
            <h2>{detail.label.replace(/_/g, " ").toLowerCase()} <StatusBadge status={detail.status} /></h2>
            <p style={{ color: "var(--color-text-muted)" }}>{detail.reason}</p>
            {detail.matching_rule_version && <p>Rule version {detail.matching_rule_version} · confidence {detail.confidence ?? "–"}</p>}
            {detail.kind === "SUGGESTION" && <AdaptiveExplanation explanation={explanation} />}

            <h3>Bank statement transactions</h3>
            {detail.bank_transactions.length === 0 && <p>–</p>}
            {detail.bank_transactions.map((b) => (
              <p key={b.id}>{b.transaction_date} · {b.entry_type} · {money(b.amount, b.currency_code)} · {b.bank_reference ?? "no ref"} · {b.narration ?? ""}</p>
            ))}
            <h3>Ledger transactions</h3>
            {detail.ledger_transactions.length === 0 && <p>–</p>}
            {detail.ledger_transactions.map((t) => (
              <p key={t.id}>{t.event_date} · {t.direction} · {money(t.amount, t.currency_code)} · {t.reference ?? "no ref"}</p>
            ))}
            {detail.kind === "GROUP" && (
              <p>Bank total {detail.bank_aggregate_amount} · ledger total {detail.ledger_aggregate_amount} · difference {detail.difference} {detail.currency_code}</p>
            )}
            {detail.fx && (
              <p><strong>FX</strong> {detail.fx.source_currency} → {detail.fx.target_currency} at {detail.fx.rate} ({detail.fx.rate_type}, {detail.fx.rate_source}, dated {detail.fx.rate_date}), tolerance {detail.fx.tolerance_pct}%</p>
            )}

            {detail.decision && (
              <p><strong>Decision:</strong> {detail.decision.decision} on {new Date(detail.decision.decided_at).toLocaleString()}
                {detail.decision.reason ? ` – ${detail.decision.reason}` : ""}</p>
            )}
            {detail.not_decidable_reason && <p style={{ color: "var(--color-warning)" }}>{detail.not_decidable_reason}</p>}
            {detail.acceptance_conflict && (
              <p style={{ color: "var(--color-danger)" }}>
                <strong>Cannot be accepted:</strong> {detail.acceptance_conflict} You can still reject this proposal.
              </p>
            )}
            {actionError && <p style={{ color: "var(--color-danger)" }}>{actionError}</p>}
            {notice && <p style={{ color: "var(--color-accent)" }}>{notice}</p>}

            {canDecide && (
              <>
                <textarea rows={3} style={{ width: "100%" }} value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason (optional to accept; at least 10 characters to reject)" />
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button className="btn-primary" disabled={!!detail.acceptance_conflict || busy} onClick={() => setConfirm("accept")}>Accept match…</button>
                  <button className="btn-secondary" disabled={reason.trim().length < 10 || busy} onClick={() => setConfirm("reject")}>Reject proposal…</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
