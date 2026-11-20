import { describe, expect, it } from "vitest";
import { describeFailure } from "@/lib/errors";

const http = (status: number, message = "") => Object.assign(new Error(message), { status });

describe("describeFailure", () => {
  it("explains a 403 as a permission problem without leaking detail and does not ask for a reload", () => {
    const f = describeFailure(http(403, "No BANK_RECONCILIATION:APPROVE permission."), { action: "accept this match" });
    expect(f.kind).toBe("forbidden");
    expect(f.message).toContain("do not have permission to accept this match");
    expect(f.refresh).toBe(false);
  });

  it("explains a 409 as a data conflict, uses the action's own wording, and asks the screen to reload", () => {
    const generic = describeFailure(http(409, "Bank row already accepted"), { action: "accept this match" });
    expect(generic.kind).toBe("conflict");
    expect(generic.message).toContain("may already have been accepted in another run");
    expect(generic.refresh).toBe(true);
    const custom = describeFailure(http(409), { action: "x", conflict: "Someone else decided this first." });
    expect(custom.message).toBe("Someone else decided this first.");
  });

  it("treats a 400 as an invalid state and keeps the backend's own explanation", () => {
    const f = describeFailure(http(400, "Only a READY run can be executed (current status: RUNNING)."), { action: "execute the run" });
    expect(f.kind).toBe("invalid_state");
    expect(f.message).toBe("Only a READY run can be executed (current status: RUNNING).");
    expect(f.refresh).toBe(true);
  });

  it("maps 401, 404, 422, network failures and unknown statuses", () => {
    expect(describeFailure(http(401)).kind).toBe("unauthenticated");
    expect(describeFailure(http(404)).kind).toBe("not_found");
    expect(describeFailure(http(404)).refresh).toBe(true);
    expect(describeFailure(http(422, "period_end must be after period_start")).message).toBe("period_end must be after period_start");
    expect(describeFailure(new TypeError("Failed to fetch")).kind).toBe("unavailable");
    expect(describeFailure(http(500, "boom"), { action: "save" })).toMatchObject({ kind: "unknown", status: 500, message: "boom" });
  });
});
