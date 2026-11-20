const tone = (s: string) => (["FAILED", "CANCELLED"].includes(s) ? "var(--color-danger)" : ["RUNNING", "DRAFT"].includes(s) ? "var(--color-warning)" : undefined);

export default function RunStatusBadge({ status }: { status: string }) {
  return <span className="badge" style={{ background: tone(status), color: tone(status) ? "#fff" : undefined }}>{status}</span>;
}
