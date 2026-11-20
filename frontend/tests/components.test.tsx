import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ConfirmDialog from "@/components/ConfirmDialog";
import ReconciliationTabs, { WORKSPACE_SECTIONS } from "@/components/ReconciliationTabs";

describe("ConfirmDialog", () => {
  const base = { title: "Execute this run?", confirmLabel: "Execute run", onConfirm: vi.fn(), onCancel: vi.fn() };
  it("renders nothing while closed, so nothing can be confirmed by accident", () => {
    expect(renderToStaticMarkup(<ConfirmDialog {...base} open={false} />)).toBe("");
  });
  it("shows the scope summary, an explicit confirm button and a cancel button", () => {
    const html = renderToStaticMarkup(<ConfirmDialog {...base} open summary={[{ label: "Entity", value: "Entity A" }, { label: "Period", value: "2026-06-01 to 2026-06-30" }]} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Entity A");
    expect(html).toContain("2026-06-01 to 2026-06-30");
    expect(html).toContain("Execute run");
    expect(html).toContain("Cancel");
  });
  it("disables both buttons while busy, so an action cannot be submitted twice", () => {
    const html = renderToStaticMarkup(<ConfirmDialog {...base} open busy />);
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
    expect(html).toContain("Working…");
  });
  it("shows a backend error inside the dialog", () => {
    expect(renderToStaticMarkup(<ConfirmDialog {...base} open error="Only a READY run can be executed." />)).toContain("Only a READY run can be executed.");
  });
});

describe("workspace navigation", () => {
  it("lists all eight reconciliation sections in working order", () => {
    expect(WORKSPACE_SECTIONS.map((s) => s.label)).toEqual([
      "Overview", "Statement imports", "Runs", "Match review", "Open items", "Assignments", "Reports", "Adaptive matching"]);
    const html = renderToStaticMarkup(<ReconciliationTabs active="runs" />);
    WORKSPACE_SECTIONS.forEach((s) => expect(html).toContain(`href="${s.href}"`));
  });
  it("marks exactly the active section as the current page", () => {
    const html = renderToStaticMarkup(<ReconciliationTabs active="imports" />);
    const current = (html.match(/<a [^>]*>/g) ?? []).filter((tag) => tag.includes('aria-current="page"'));
    expect(current).toHaveLength(1);                                               // exactly one link is marked current...
    expect(current[0]).toContain('href="/reconciliation/imports"');                // ...and it is the active section
  });
});
