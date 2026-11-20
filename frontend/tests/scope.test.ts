import { describe, expect, it } from "vitest";
import { accountLabel, accountsForScope, banksForEntity, currenciesOf, EMPTY_SCOPE, entitiesForGroup, nextScope } from "@/lib/scope";

const entities = [{ id: "e1", name: "Alpha", group_id: "g1" }, { id: "e2", name: "Beta", group_id: "g1" }, { id: "e3", name: "Gamma", group_id: "g2" }];
const banks = [{ id: "b1", name: "First Bank" }, { id: "b2", name: "Second Bank" }, { id: "b3", name: "Unused Bank" }];
const accounts = [
  { id: "a1", legal_entity_id: "e1", bank_id: "b1", account_name: "Ops", account_number_masked: "****0011", currency_code: "NGN" },
  { id: "a2", legal_entity_id: "e1", bank_id: "b2", account_name: "USD", account_number_masked: "****0022", currency_code: "USD" },
  { id: "a3", legal_entity_id: "e2", bank_id: "b1", account_name: "Ops", account_number_masked: "****0033", currency_code: "NGN" },
];

describe("scope narrowing", () => {
  it("narrows entities by group and accounts by entity, bank and currency", () => {
    expect(entitiesForGroup(entities, "g1").map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(entitiesForGroup(entities, "").length).toBe(3);
    expect(accountsForScope(accounts, { entityId: "e1" }).map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(accountsForScope(accounts, { entityId: "e1", bankId: "b2" }).map((a) => a.id)).toEqual(["a2"]);
    expect(accountsForScope(accounts, { currency: "NGN" }).map((a) => a.id)).toEqual(["a1", "a3"]);
  });
  it("offers only banks that hold an account in the chosen entity, and the currencies actually present", () => {
    expect(banksForEntity(banks, accounts, "e1").map((b) => b.id)).toEqual(["b1", "b2"]);
    expect(banksForEntity(banks, accounts, "e2").map((b) => b.id)).toEqual(["b1"]);
    expect(currenciesOf(accounts)).toEqual(["NGN", "USD"]);
  });
  it("labels an account with its bank and masked number, never a full number", () => {
    expect(accountLabel(accounts[0], banks)).toBe("First Bank · Ops ****0011 (NGN)");
  });
});

describe("nextScope", () => {
  it("clears an account that no longer matches a newly chosen entity, so a stale pair cannot be submitted", () => {
    const chosen = nextScope(EMPTY_SCOPE, { accountId: "a1" }, accounts, entities);
    expect(chosen).toMatchObject({ entityId: "e1", bankId: "b1", currency: "NGN", accountId: "a1" });
    expect(nextScope(chosen, { entityId: "e2" }, accounts, entities).accountId).toBe("");
  });
  it("clears the entity when a different group is chosen, and the account with it", () => {
    const start = nextScope(EMPTY_SCOPE, { accountId: "a1" }, accounts, entities);
    const moved = nextScope(start, { groupId: "g2" }, accounts, entities);
    expect(moved.entityId).toBe("");
    expect(moved.accountId).toBe("");
  });
  it("keeps a still-valid choice when only an unrelated field changes", () => {
    const start = nextScope(EMPTY_SCOPE, { entityId: "e1", accountId: "a1" }, accounts, entities);
    expect(nextScope(start, { groupId: "g1" }, accounts, entities)).toMatchObject({ entityId: "e1", accountId: "a1" });
  });
});

import { accountsFromReport, entitiesFromReport } from "@/lib/scope";

describe("fallback selectors built from the reconciliation reports", () => {
  const entityRows = [
    { entity: "Alpha", code: "ALP", _drill: { report: "exceptions", params: { legal_entity_id: "e1" } } },
    { entity: "Beta", _drill: { report: "exceptions", params: { legal_entity_id: "e2" } } },
    { entity: "No drill" },
  ];
  it("reads each entity id from the report row and skips rows without one", () => {
    expect(entitiesFromReport(entityRows).map((e) => [e.id, e.name])).toEqual([["e1", "Alpha"], ["e2", "Beta"]]);
  });
  it("builds accounts and banks only for entities the user was given, never inventing access", () => {
    const entities = entitiesFromReport(entityRows);
    const { accounts, banks } = accountsFromReport([
      { id: "a1", entity: "Alpha", bank: "First Bank", account: "******0011", currency: "NGN" },
      { id: "a2", entity: "Beta", bank: "First Bank", account: "******0022", currency: "USD" },
      { id: "a3", entity: "Somebody Else", bank: "Other Bank", account: "******0033", currency: "NGN" },
      { entity: "Alpha", bank: "First Bank", account: "no id" },
    ], entities);
    expect(accounts.map((a) => [a.id, a.legal_entity_id])).toEqual([["a1", "e1"], ["a2", "e2"]]);      // a3 (unknown entity) and the id-less row are dropped
    expect(banks).toEqual([{ id: "bank:First Bank", name: "First Bank" }]);
    expect(accountsForScope(accounts, { entityId: "e1" }).map((a) => a.id)).toEqual(["a1"]);
    expect(accountLabel(accounts[0], banks)).toBe("First Bank · Account ******0011 (NGN)");            // still masked
  });
});
