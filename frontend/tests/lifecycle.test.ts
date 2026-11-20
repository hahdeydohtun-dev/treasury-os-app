import { describe, expect, it } from "vitest";
import { batchCanConfirm, batchIsFinal, batchSteps, runCanCancel, runCanExecute, runIsTerminal, runSteps } from "@/lib/lifecycle";

const states = (steps: { state: string }[]) => steps.map((s) => s.state);

describe("run lifecycle", () => {
  it("shows DRAFT -> READY -> RUNNING -> COMPLETED with the current step marked", () => {
    expect(runSteps("READY").map((s) => s.key)).toEqual(["DRAFT", "READY", "RUNNING", "COMPLETED"]);
    expect(states(runSteps("READY"))).toEqual(["done", "current", "pending", "pending"]);
    expect(states(runSteps("RUNNING"))).toEqual(["done", "done", "current", "pending"]);
    expect(states(runSteps("COMPLETED"))).toEqual(["done", "done", "done", "done"]);
  });
  it("shows FAILED and CANCELLED as their own end states rather than as success", () => {
    expect(runSteps("FAILED").at(-1)).toMatchObject({ key: "FAILED", state: "failed" });
    expect(runSteps("CANCELLED").at(-1)).toMatchObject({ key: "CANCELLED", state: "stopped" });
    expect(runSteps("FAILED").some((s) => s.key === "COMPLETED")).toBe(false);
  });
  it("offers execution only for READY, cancellation only before execution, and marks terminal states", () => {
    expect(["DRAFT", "READY", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"].filter(runCanExecute)).toEqual(["READY"]);
    expect(["DRAFT", "READY", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"].filter(runCanCancel)).toEqual(["DRAFT", "READY"]);
    expect(["RUNNING", "READY", "COMPLETED", "FAILED"].filter(runIsTerminal)).toEqual(["COMPLETED", "FAILED"]);
  });
});

describe("statement import lifecycle", () => {
  it("shows the validated-but-not-imported state as awaiting confirmation, never as imported", () => {
    const steps = batchSteps("READY_FOR_IMPORT");
    expect(steps.map((s) => s.key)).toEqual(["UPLOADED", "VALIDATING", "VALIDATED", "READY_FOR_IMPORT", "IMPORTING", "IMPORTED"]);
    expect(states(steps)).toEqual(["done", "done", "done", "current", "pending", "pending"]);
  });
  it("shows FAILED at validation and PARTIALLY_IMPORTED as the final step needing attention", () => {
    expect(batchSteps("FAILED")[1]).toMatchObject({ key: "FAILED", state: "failed" });
    expect(batchSteps("PARTIALLY_IMPORTED").at(-1)).toMatchObject({ key: "PARTIALLY_IMPORTED", state: "current" });
    expect(batchSteps("IMPORTED").at(-1)).toMatchObject({ key: "IMPORTED", state: "done" });
  });
  it("allows confirmation only from READY_FOR_IMPORT or PARTIALLY_IMPORTED, exactly as the backend does", () => {
    const all = ["UPLOADED", "VALIDATING", "VALIDATED", "READY_FOR_IMPORT", "IMPORTING", "IMPORTED", "PARTIALLY_IMPORTED", "FAILED", "CANCELLED"];
    expect(all.filter(batchCanConfirm)).toEqual(["READY_FOR_IMPORT", "PARTIALLY_IMPORTED"]);
    expect(all.filter(batchIsFinal)).toEqual(["IMPORTED", "FAILED", "CANCELLED"]);
  });
});

import { importBlocker } from "@/lib/lifecycle";

describe("importBlocker", () => {
  it("says nothing when the backend allows the import", () => {
    expect(importBlocker("READY_FOR_IMPORT", 5)).toBeNull();
    expect(importBlocker("PARTIALLY_IMPORTED", 2)).toBeNull();
  });
  it("explains an all-invalid file (VALIDATED with no valid rows) rather than calling it FAILED", () => {
    expect(importBlocker("VALIDATED", 0)).toContain("No rows passed validation");
    expect(importBlocker("VALIDATED", 3)).toContain("not yet marked ready");
  });
  it("explains finished, failed, cancelled and in-progress states", () => {
    expect(importBlocker("IMPORTED", 5)).toContain("already been imported");
    expect(importBlocker("FAILED", 0)).toContain("FAILED");
    expect(importBlocker("CANCELLED", 0)).toContain("cancelled");
    expect(importBlocker("VALIDATING", 0)).toContain("still processing");
  });
});
