// The backend's lifecycles, as display steps. Pure functions: they only describe the status the backend reported.
export type StepState = "done" | "current" | "pending" | "failed" | "stopped";
export interface Step { key: string; label: string; state: StepState }

const human = (key: string) => key.replace(/_/g, " ");

function flow(keys: string[], status: string, terminal: Record<string, { replaces: number; state: StepState; done: number }>): Step[] {
  const mark = terminal[status];
  if (mark) {
    // An end state replaces one step of the normal flow. Only the steps we can be sure were reached are shown as done.
    return keys.map((key, i) => (i === mark.replaces
      ? { key: status, label: human(status), state: mark.state }
      : { key, label: human(key), state: i < mark.done ? "done" : "pending" } as Step));
  }
  const at = keys.indexOf(status);
  return keys.map((key, i) => ({ key, label: human(key), state: at < 0 ? "pending" : i < at ? "done" : i === at ? (i === keys.length - 1 ? "done" : "current") : "pending" }));
}

/** DRAFT -> READY -> RUNNING -> COMPLETED, or FAILED / CANCELLED. */
export const RUN_FLOW = ["DRAFT", "READY", "RUNNING", "COMPLETED"];
export const runSteps = (status: string): Step[] =>
  flow(RUN_FLOW, status, { FAILED: { replaces: 3, state: "failed", done: 3 }, CANCELLED: { replaces: 3, state: "stopped", done: 1 } });

/** UPLOADED -> VALIDATING -> (FAILED | VALIDATED / READY_FOR_IMPORT) -> IMPORTING -> IMPORTED / PARTIALLY_IMPORTED. */
export const BATCH_FLOW = ["UPLOADED", "VALIDATING", "VALIDATED", "READY_FOR_IMPORT", "IMPORTING", "IMPORTED"];
export const batchSteps = (status: string): Step[] =>
  flow(BATCH_FLOW, status, {
    FAILED: { replaces: 1, state: "failed", done: 1 }, CANCELLED: { replaces: 5, state: "stopped", done: 1 },
    PARTIALLY_IMPORTED: { replaces: 5, state: "current", done: 5 },
  });

export const runIsTerminal = (status: string) => ["COMPLETED", "FAILED", "CANCELLED"].includes(status);
/** Only a READY run can be executed (the backend enforces this; the UI merely does not offer the button otherwise). */
export const runCanExecute = (status: string) => status === "READY";
export const runCanCancel = (status: string) => status === "DRAFT" || status === "READY";
/** The backend accepts a confirm from READY_FOR_IMPORT, or PARTIALLY_IMPORTED to import the rows still pending. */
export const batchCanConfirm = (status: string) => status === "READY_FOR_IMPORT" || status === "PARTIALLY_IMPORTED";
/** Why a statement import cannot be confirmed right now, in plain words, or null when it can. A file whose rows all fail validation ends as
 *  VALIDATED with no valid rows (not FAILED), so the reason must come from the row counts as well as the status. */
export function importBlocker(status: string, validRows: number): string | null {
  if (batchCanConfirm(status)) return null;
  if (status === "IMPORTED") return "This statement has already been imported.";
  if (status === "FAILED") return "The system reports this file as FAILED, so it cannot be imported.";
  if (status === "CANCELLED") return "This import was cancelled.";
  if (status === "VALIDATED" && validRows === 0) return "No rows passed validation, so nothing can be imported. Fix the errors below and upload the file again.";
  if (status === "VALIDATED") return "The file is validated but not yet marked ready for import.";
  return "The system is still processing this file.";
}

export const batchIsFinal = (status: string) => ["IMPORTED", "FAILED", "CANCELLED"].includes(status);
