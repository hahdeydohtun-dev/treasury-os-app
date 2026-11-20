"use client";

import Link from "next/link";
import type { ReportDrill, ReportKpi, ReportTable } from "@/lib/api-client";

// Renders what a Stage 5F report endpoint returned. Nothing here calculates a figure: every number, percentage and total is the backend's,
// shown as received (money is an exact string per currency and is never added across currencies).
export function KpiGrid({ kpis, only }: { kpis: ReportKpi[]; only?: string[] }) {
  const shown = only ? kpis.filter((k) => only.includes(k.key)) : kpis;
  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
      {shown.map((k) => (
        <div key={k.key} className="card" title={`${k.definition}\nSource: ${k.source}`} style={{ minWidth: 160, flex: "1 1 160px" }}>
          <div style={{ color: "var(--color-text-muted)", fontSize: 12 }}>{k.label}</div>
          <div style={{ fontSize: 24, fontWeight: 700 }}>{k.value === null ? "n/a" : String(k.value)}</div>
        </div>
      ))}
    </div>
  );
}

export function DataTable({ table, hrefFor, empty }: { table: ReportTable; hrefFor?: (drill: ReportDrill) => string | null; empty?: string }) {
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <h2>{table.title}</h2>
      {table.rows.length === 0 ? <p style={{ color: "var(--color-text-muted)" }}>{empty ?? "No records."}</p> : (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead><tr style={{ color: "var(--color-text-muted)" }}>
            {table.columns.map((c) => <th key={c.key} style={{ padding: "6px 8px", textAlign: c.align }}>{c.label}</th>)}{hrefFor && <th />}</tr></thead>
          <tbody>{table.rows.map((row, i) => {
            const drill = row["_drill"] as ReportDrill | undefined;
            const href = drill && hrefFor ? hrefFor(drill) : null;
            return (
              <tr key={i} style={{ borderTop: "1px solid var(--color-border)" }}>
                {table.columns.map((c) => {
                  const v = row[c.key];
                  const flagged = c.key === "state" && v === "NOT YET RECONCILED";
                  return <td key={c.key} style={{ padding: "6px 8px", textAlign: c.align, color: flagged ? "var(--color-warning)" : undefined, fontWeight: flagged ? 700 : undefined }}>
                    {v === null || v === undefined || v === "" ? "–" : String(v)}</td>;
                })}
                {hrefFor && <td>{href && <Link href={href} style={{ color: "var(--color-accent)" }}>Open →</Link>}</td>}
              </tr>);
          })}</tbody>
        </table>
      )}
    </div>
  );
}
