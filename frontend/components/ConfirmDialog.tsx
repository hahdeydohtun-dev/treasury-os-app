"use client";

import { ReactNode, useEffect } from "react";

// A confirmation step for every consequential action (executing a run, importing a statement, accepting or rejecting a match, closing an
// exception). It shows WHAT will happen and to WHICH scope, and it cannot be confirmed twice: the confirm button is disabled while busy.
// Confirming only calls the backend; the backend remains the authority on whether the action is allowed.
export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  summary?: { label: string; value: ReactNode }[];
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  tone?: "default" | "danger";
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog(p: ConfirmDialogProps) {
  const { open, busy, onCancel } = p;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;
  return (
    <div role="presentation" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" className="card"
           style={{ maxWidth: 520, width: "100%", maxHeight: "90vh", overflowY: "auto", background: "var(--color-surface, #111827)" }}>
        <h2 id="confirm-dialog-title" style={{ marginTop: 0 }}>{p.title}</h2>
        {p.summary && p.summary.length > 0 && (
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 16px", margin: "0 0 12px" }}>
            {p.summary.map((row) => (
              <div key={row.label} style={{ display: "contents" }}>
                <dt style={{ color: "var(--color-text-muted)" }}>{row.label}</dt>
                <dd style={{ margin: 0 }}>{row.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {p.children}
        {p.error && <p role="alert" className="error-text">{p.error}</p>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
          <button className="btn-secondary" disabled={p.busy} onClick={p.onCancel}>{p.cancelLabel ?? "Cancel"}</button>
          <button className="btn-primary" disabled={p.busy} onClick={p.onConfirm}
                  style={p.tone === "danger" ? { background: "var(--color-danger, #b91c1c)" } : undefined}>
            {p.busy ? "Working…" : p.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
