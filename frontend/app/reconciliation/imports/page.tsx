"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ExcelTemplateOut, ImportBatchDetailOut, ImportBatchOut, ImportIssueOut } from "@/lib/api-client";
import { describeFailure } from "@/lib/errors";
import { batchCanConfirm, batchSteps, importBlocker } from "@/lib/lifecycle";
import { EMPTY_SCOPE, Scope } from "@/lib/scope";
import { useAuthToken } from "@/lib/use-auth-token";
import { useScopeOptions } from "@/lib/use-scope-options";
import ConfirmDialog from "@/components/ConfirmDialog";
import ReconciliationTabs from "@/components/ReconciliationTabs";
import ScopeSelector from "@/components/ScopeSelector";

const TEMPLATE = "BANK_STATEMENT";
const STEP_COLOUR = { done: "#15803d", current: "#0369a1", pending: "#64748b", failed: "#b91c1c", stopped: "#b45309" } as const;
const isDuplicate = (i: ImportIssueOut) => /duplicate/i.test(i.error_code) || /duplicate/i.test(i.message);

// Stage 5A ingestion, through the Excel Data Hub endpoints. UPLOADING ONLY VALIDATES: no bank statement transaction exists until the user
// confirms. Duplicate handling, validation and authorization are the backend's; this page shows what it reports and never edits row data.
export default function StatementImportsPage() {
  const token = useAuthToken();
  const options = useScopeOptions(token);
  const [scope, setScope] = useState<Scope>(EMPTY_SCOPE);
  const [template, setTemplate] = useState<ExcelTemplateOut | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [batch, setBatch] = useState<ImportBatchDetailOut | null>(null);
  const [history, setHistory] = useState<ImportBatchOut[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [severity, setSeverity] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [result, setResult] = useState<{ imported: number; skipped: number; status: string } | null>(null);

  useEffect(() => {
    if (!token) return;
    api.listTemplates(token).then((all) => {
      const versions = all.filter((t) => t.code === TEMPLATE && t.is_active).sort((a, b) => b.version - a.version);
      setTemplate(versions[0] ?? null);
    }).catch(() => setTemplate(null));
  }, [token]);

  const loadHistory = useCallback(() => {
    if (!token) return;
    api.listImportHistory(token, { template_code: TEMPLATE, legal_entity_id: scope.entityId, limit: 25 }).then(setHistory).catch(() => setHistory([]));
  }, [token, scope.entityId]);
  useEffect(loadHistory, [loadHistory]);

  const refreshBatch = useCallback((id: string) => {
    if (!token) return;
    api.getValidation(token, id).then(setBatch).catch((e) => setError(describeFailure(e, { action: "view this import" }).message));
  }, [token]);

  // If the backend reports the batch is still being checked, keep asking until it settles.
  useEffect(() => {
    if (!batch || !["UPLOADED", "VALIDATING", "IMPORTING"].includes(batch.status)) return;
    const timer = setInterval(() => refreshBatch(batch.id), 2000);
    return () => clearInterval(timer);
  }, [batch, refreshBatch]);

  const account = options.accounts.find((a) => a.id === scope.accountId);
  const entity = options.entities.find((e) => e.id === scope.entityId);

  async function upload() {
    if (!token || !file || !template || !scope.entityId || uploading) return;
    setUploading(true); setError(null); setResult(null); setBatch(null);
    try {
      const created = await api.uploadExcel(token, file, template.code, template.version, scope.entityId);
      setBatch(created); setFile(null); setFileKey((k) => k + 1);
      loadHistory();
    } catch (e) {
      setError(describeFailure(e, { action: "upload a bank statement for this entity" }).message);
    } finally {
      setUploading(false);
    }
  }

  async function confirmImport() {
    if (!token || !batch || importing) return;
    setImporting(true); setDialogError(null);
    try {
      const done = await api.confirmImport(token, batch.id);
      setResult({ imported: done.imported_rows, skipped: done.skipped_rows, status: done.batch.status });
      setConfirming(false);
      refreshBatch(batch.id); loadHistory();
    } catch (e) {
      const failure = describeFailure(e, { action: "import this statement" });
      setDialogError(failure.message);
      if (failure.refresh) refreshBatch(batch.id);
    } finally {
      setImporting(false);
    }
  }

  if (token === undefined) return null;
  if (token === null) return <p>Please <Link href="/login">sign in</Link> to import bank statements.</p>;
  const issues = (batch?.issues ?? []).filter((i) => !severity || i.severity === severity);
  const duplicates = (batch?.issues ?? []).filter(isDuplicate);
  const severities = Array.from(new Set((batch?.issues ?? []).map((i) => i.severity)));

  return (
    <div>
      <h1>Bank statement imports</h1>
      <p style={{ color: "var(--color-text-muted)" }}>
        <strong>Uploading a file only validates it.</strong> No bank statement transactions are created until you review the validation results
        and confirm the import. Duplicate rows are detected and handled by the system, not by this page.
      </p>
      <ReconciliationTabs active="imports" />

      <div className="card">
        <h2>1. Upload and validate</h2>
        {options.error && <p className="error-text">{options.error}</p>}
        <ScopeSelector options={options} scope={scope} onChange={(s) => { setScope(s); setBatch(null); setResult(null); }}
                       show={{ currency: false, group: true }} required={{ entity: true }} />
        <p style={{ color: "var(--color-text-muted)", fontSize: 13 }}>
          The statement file identifies the bank account on each row. {account ? `You expect this file to contain ${account.account_number_masked} (${account.currency_code}); ` : "Pick the account you expect, then "}
          check the validation issues below for any account the system does not accept.
        </p>
        {!template && <p style={{ color: "var(--color-warning)" }}>The bank statement template is not available to you, so uploads are unavailable.</p>}
        <div style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap" }}>
          <label>Statement file (.xlsx) *<br /><input key={fileKey} type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <button className="btn-primary" disabled={!file || !template || !scope.entityId || uploading} onClick={upload}>{uploading ? "Uploading and validating…" : "Upload and validate"}</button>
        </div>
        {!scope.entityId && <p style={{ color: "var(--color-text-muted)", fontSize: 12 }}>Choose an entity to enable the upload.</p>}
        {error && <p role="alert" className="error-text">{error}</p>}
      </div>

      {batch && (
        <div className="card">
          <h2>2. Validation results · {batch.file_name}</h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            {batchSteps(batch.status).map((s) => <span key={s.key} className="badge" style={{ background: STEP_COLOUR[s.state], color: "#fff" }}>{s.label}</span>)}
          </div>
          <p>Status reported by the system: <strong>{batch.status}</strong>. {batch.status === "READY_FOR_IMPORT" && "Nothing has been imported yet."}</p>
          {batch.invalid_rows > 0 && (
            <p role="alert" className="error-text">
              {batch.invalid_rows} row(s) failed validation and will NOT be imported.{batch.valid_rows === 0 ? " No row passed validation, so nothing can be imported from this file." : ""}
            </p>)}
          <table style={{ borderCollapse: "collapse" }}><tbody>
            {([["Rows in the file", batch.total_rows], ["Valid rows", batch.valid_rows], ["Invalid rows", batch.invalid_rows], ["Rows with warnings", batch.warning_rows],
               ["Rows excluded as exact duplicates", batch.duplicate_rows], ["Rows already imported", batch.imported_rows]] as [string, number][]).map(([k, v]) => (
              <tr key={k}><td style={{ padding: "3px 16px 3px 0", color: "var(--color-text-muted)" }}>{k}</td><td>{v}</td></tr>))}
          </tbody></table>
          <p style={{ color: "var(--color-text-muted)", fontSize: 12 }}>The statement period is not reported by the validation endpoint; the row count above is the transaction count.</p>

          {duplicates.length > 0 && (
            <div style={{ borderLeft: "3px solid var(--color-warning)", paddingLeft: 12, margin: "12px 0" }}>
              <strong>Possible duplicates ({duplicates.length})</strong>
              <ul>{duplicates.slice(0, 8).map((d, i) => <li key={i}>Row {d.row_number}: {d.message}</li>)}</ul>
              {duplicates.length > 8 && <p style={{ fontSize: 12 }}>…and {duplicates.length - 8} more in the issues table below.</p>}
              <p style={{ fontSize: 12, color: "var(--color-text-muted)" }}>The system decides which duplicates are skipped; this page cannot override it.</p>
            </div>)}

          <h3>Errors and warnings</h3>
          {batch.issues.length === 0 ? <p>No errors or warnings.</p> : (
            <>
              <label>Severity <select value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">All</option>{severities.map((s) => <option key={s}>{s}</option>)}</select></label>
              <div style={{ overflowX: "auto", maxHeight: 320, overflowY: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr style={{ textAlign: "left", color: "var(--color-text-muted)" }}><th>Row</th><th>Severity</th><th>Column</th><th>Code</th><th>Message</th></tr></thead>
                  <tbody>{issues.map((i, k) => (
                    <tr key={k} style={{ borderTop: "1px solid var(--color-border)" }}>
                      <td>{i.row_number}</td><td>{i.severity}</td><td>{i.column_name ?? "–"}</td><td>{i.error_code}</td><td>{i.message}</td></tr>))}</tbody>
                </table>
              </div>
            </>)}

          <div style={{ marginTop: 12 }}>
            <button className="btn-primary" disabled={!batchCanConfirm(batch.status) || importing} onClick={() => { setDialogError(null); setConfirming(true); }}>Review and import…</button>
            {importBlocker(batch.status, batch.valid_rows) && <span style={{ color: "var(--color-text-muted)", fontSize: 12, marginLeft: 8 }}>{importBlocker(batch.status, batch.valid_rows)}</span>}
          </div>
          {result && (
            <p role="status" style={{ color: result.status === "IMPORTED" ? "var(--color-accent)" : "var(--color-warning)" }}>
              {result.status === "IMPORTED" && `Import complete: ${result.imported} transaction(s) imported, ${result.skipped} skipped.`}
              {result.status === "PARTIALLY_IMPORTED" && `Partially imported: ${result.imported} imported and ${result.skipped} skipped. Review the issues and the history before relying on this statement.`}
              {!["IMPORTED", "PARTIALLY_IMPORTED"].includes(result.status) && `Import finished with status ${result.status}: ${result.imported} imported, ${result.skipped} skipped.`}
            </p>)}
        </div>
      )}

      <div className="card" style={{ overflowX: "auto" }}>
        <h2>Import history</h2>
        {history.length === 0 ? <p style={{ color: "var(--color-text-muted)" }}>No bank statement imports yet{scope.entityId ? " for this entity" : ""}.</p> : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr style={{ textAlign: "left", color: "var(--color-text-muted)" }}><th style={{ padding: "6px 8px" }}>Uploaded</th><th>File</th><th>Status</th><th>Rows</th><th>Valid</th><th>Duplicates</th><th>Imported</th><th /></tr></thead>
            <tbody>{history.map((h) => (
              <tr key={h.id} style={{ borderTop: "1px solid var(--color-border)" }}>
                <td style={{ padding: "6px 8px" }}>{new Date(h.uploaded_at).toLocaleString()}</td><td>{h.file_name}</td><td>{h.status}</td>
                <td>{h.total_rows}</td><td>{h.valid_rows}</td><td>{h.duplicate_rows}</td><td>{h.imported_rows}</td>
                <td><button className="btn-secondary" onClick={() => { setResult(null); refreshBatch(h.id); }}>Open</button></td></tr>))}</tbody>
          </table>)}
      </div>

      <ConfirmDialog open={confirming} title="Import this bank statement?" confirmLabel="Import now" busy={importing} error={dialogError}
                     onConfirm={confirmImport} onCancel={() => setConfirming(false)}
                     summary={batch ? [
                       { label: "Entity", value: entity?.name ?? "—" }, { label: "File", value: batch.file_name },
                       { label: "Rows to import", value: batch.valid_rows }, { label: "Duplicates excluded", value: batch.duplicate_rows },
                       { label: "Rows with warnings", value: batch.warning_rows }, { label: "Invalid rows (not imported)", value: batch.invalid_rows }] : []}>
        <p>This creates bank statement transactions from the valid rows. It does not run any reconciliation and does not change any ledger record.</p>
      </ConfirmDialog>
    </div>
  );
}
