"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, MatchReviewSummary } from "@/lib/api-client";
import { useAuthToken } from "@/lib/use-auth-token";

// The reconciliation workspace navigation: one place for all eight sections, in the order a Treasury team works through them.
// EXCEPTIONS (unresolved items needing investigation) and MATCH REVIEW (engine proposals awaiting a decision) stay separate and show
// their counts: a proposal is not a reconciliation until a person accepts it.
export type WorkspaceSection = "overview" | "imports" | "runs" | "review" | "exceptions" | "assignments" | "reports" | "adaptive";

export const WORKSPACE_SECTIONS: { key: WorkspaceSection; label: string; href: string }[] = [
  { key: "overview", label: "Overview", href: "/reconciliation" },
  { key: "imports", label: "Statement imports", href: "/reconciliation/imports" },
  { key: "runs", label: "Runs", href: "/reconciliation/runs" },
  { key: "review", label: "Match review", href: "/reconciliation/match-review" },
  { key: "exceptions", label: "Open items", href: "/reconciliation/open-items" },
  { key: "assignments", label: "Assignments", href: "/reconciliation/assignments" },
  { key: "reports", label: "Reports", href: "/reconciliation/reports" },
  { key: "adaptive", label: "Adaptive matching", href: "/reconciliation/adaptive" },
];

export default function ReconciliationTabs({ active, refreshKey }: { active: WorkspaceSection; refreshKey?: number }) {
  const token = useAuthToken();
  const [summary, setSummary] = useState<MatchReviewSummary | null>(null);

  useEffect(() => {
    if (!token) return;
    api.getMatchReviewSummary(token).then(setSummary).catch(() => setSummary(null));
  }, [token, refreshKey]);

  const tab = (isActive: boolean): React.CSSProperties => ({
    padding: "8px 12px", borderRadius: 6, textDecoration: "none", fontWeight: 600, fontSize: 14,
    border: "1px solid var(--color-border, #334)", color: "inherit",
    background: isActive ? "var(--color-accent, #3b82f6)" : "transparent",
  });
  const count = (n: number | undefined, colour: string) => (
    <span className="badge" style={{ marginLeft: 6, background: colour, color: "#fff" }}>{n ?? "–"}</span>
  );

  return (
    <nav aria-label="Reconciliation workspace" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
      {WORKSPACE_SECTIONS.map((s) => (
        <Link key={s.key} href={s.href} style={tab(active === s.key)} aria-current={active === s.key ? "page" : undefined}>
          {s.label}
          {s.key === "review" && count(summary?.pending_decisions, "#0369a1")}
          {s.key === "exceptions" && count(summary?.open_exceptions, "#b45309")}
        </Link>
      ))}
    </nav>
  );
}
