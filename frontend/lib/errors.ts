// Turns an API failure into something a Treasury user can act on. The backend is always the authority: this only EXPLAINS a refusal
// (and says whether the screen should reload its data); it never decides what a user may do.
export type FailureKind =
  | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "invalid_state" | "validation" | "unavailable" | "unknown";

export interface Failure {
  kind: FailureKind;
  status: number | null;
  message: string;
  /** The server state may have moved on (or the record is gone): the screen should reload what it shows. */
  refresh: boolean;
}

export interface FailureContext {
  /** Short verb phrase used in the message, for example "accept this match". */
  action: string;
  /** What a 409 means for this action; replaces the generic conflict explanation. */
  conflict?: string;
}

const statusOf = (err: unknown): number | null =>
  typeof err === "object" && err !== null && typeof (err as { status?: unknown }).status === "number" ? (err as { status: number }).status : null;

const messageOf = (err: unknown): string => (err instanceof Error && err.message ? err.message : "");

export function describeFailure(err: unknown, context: FailureContext = { action: "complete this action" }): Failure {
  const status = statusOf(err);
  const detail = messageOf(err);
  if (status === 401) {
    return { kind: "unauthenticated", status, refresh: false, message: "Your session has expired. Please sign in again." };
  }
  if (status === 403) {
    return {
      kind: "forbidden", status, refresh: false,
      message: `You do not have permission to ${context.action}. Your role may not include it for this entity. Ask an administrator if you need access.`,
    };
  }
  if (status === 404) {
    return { kind: "not_found", status, refresh: true, message: "This record was not found, or you do not have access to it. The list has been reloaded." };
  }
  if (status === 409) {
    return {
      kind: "conflict", status, refresh: true,
      message: context.conflict ??
        `This could not be completed because the data changed elsewhere (for example a transaction may already have been accepted in another run). The latest state has been reloaded.${detail ? ` Detail: ${detail}` : ""}`,
    };
  }
  if (status === 400) {
    return { kind: "invalid_state", status, refresh: true, message: detail || `This is not possible in the current state, so you cannot ${context.action}.` };
  }
  if (status === 422) {
    return { kind: "validation", status, refresh: false, message: detail || "Some of the information entered is not valid." };
  }
  if (status === null) {
    return { kind: "unavailable", status, refresh: false, message: "Unable to reach the server. Check your connection and try again." };
  }
  return { kind: "unknown", status, refresh: false, message: detail || `Could not ${context.action} (error ${status}).` };
}
