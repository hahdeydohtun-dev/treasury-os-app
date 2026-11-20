// Scope selection helpers (Group -> Entity -> Bank -> Account -> Currency). They only NARROW the choices a user is offered, from lists
// the backend already limited to what that user may see. They never decide authorization and never total any money.
export interface EntityRef { id: string; name: string; code?: string; group_id: string }
export interface BankRef { id: string; name: string }
export interface AccountRef {
  id: string; legal_entity_id: string; bank_id: string; account_name: string; account_number_masked: string; currency_code: string;
}
export interface Scope { groupId: string; entityId: string; bankId: string; accountId: string; currency: string }
export const EMPTY_SCOPE: Scope = { groupId: "", entityId: "", bankId: "", accountId: "", currency: "" };

export const entitiesForGroup = (entities: EntityRef[], groupId: string): EntityRef[] =>
  groupId ? entities.filter((e) => e.group_id === groupId) : entities;

export function accountsForScope(accounts: AccountRef[], s: Partial<Scope>): AccountRef[] {
  return accounts.filter((a) =>
    (!s.entityId || a.legal_entity_id === s.entityId) && (!s.bankId || a.bank_id === s.bankId) && (!s.currency || a.currency_code === s.currency));
}

/** Banks that actually hold an account in the chosen entity (or any visible account when no entity is chosen). */
export function banksForEntity(banks: BankRef[], accounts: AccountRef[], entityId: string): BankRef[] {
  const used = new Set(accounts.filter((a) => !entityId || a.legal_entity_id === entityId).map((a) => a.bank_id));
  return banks.filter((b) => used.has(b.id));
}

export const currenciesOf = (accounts: AccountRef[]): string[] => Array.from(new Set(accounts.map((a) => a.currency_code))).sort();

export const accountLabel = (a: AccountRef, banks: BankRef[]): string => {
  const bank = banks.find((b) => b.id === a.bank_id)?.name;
  return `${bank ? `${bank} · ` : ""}${a.account_name} ${a.account_number_masked} (${a.currency_code})`;
};

// A user who can work reconciliation does not necessarily hold the Group/Entity or Banks & Accounts VIEW permissions the lookup endpoints
// need. In that case the selectors are built from what the reconciliation reports already return for that user (still limited by the
// backend to their authorized entities). The bank is then identified by name, because the report does not expose a bank id.
export type ReportRow = Record<string, unknown>;

export function entitiesFromReport(rows: ReportRow[]): EntityRef[] {
  return rows.flatMap((r) => {
    const id = (r["_drill"] as { params?: Record<string, string> } | undefined)?.params?.legal_entity_id;
    return id ? [{ id, name: String(r["entity"] ?? ""), code: r["code"] ? String(r["code"]) : undefined, group_id: "" }] : [];
  });
}

export function accountsFromReport(rows: ReportRow[], entities: EntityRef[]): { accounts: AccountRef[]; banks: BankRef[] } {
  const entityByName = new Map(entities.map((e) => [e.name, e.id]));
  const banks = new Map<string, BankRef>();
  const accounts: AccountRef[] = [];
  for (const r of rows) {
    const entityId = entityByName.get(String(r["entity"] ?? ""));
    if (!r["id"] || !entityId) continue;                       // an account whose entity is not in the user's list is never offered
    const bankName = String(r["bank"] ?? "");
    const bankId = `bank:${bankName}`;
    banks.set(bankId, { id: bankId, name: bankName });
    accounts.push({ id: String(r["id"]), legal_entity_id: entityId, bank_id: bankId, account_name: "Account",
                    account_number_masked: String(r["account"] ?? ""), currency_code: String(r["currency"] ?? "") });
  }
  return { accounts, banks: Array.from(banks.values()) };
}

/** Apply a change and clear every choice it makes invalid, so a stale entity/account pair can never be submitted. */
export function nextScope(prev: Scope, patch: Partial<Scope>, accounts: AccountRef[], entities: EntityRef[]): Scope {
  const next = { ...prev, ...patch };
  if ("groupId" in patch && next.entityId && !entitiesForGroup(entities, next.groupId).some((e) => e.id === next.entityId)) next.entityId = "";
  if (next.accountId) {
    const account = accounts.find((a) => a.id === next.accountId);
    const outsideGroup = !!account && !!next.groupId && !entitiesForGroup(entities, next.groupId).some((e) => e.id === account.legal_entity_id);
    if (!account || outsideGroup || (next.entityId && account.legal_entity_id !== next.entityId) || (next.bankId && account.bank_id !== next.bankId)
        || (next.currency && account.currency_code !== next.currency)) next.accountId = "";
  }
  if (patch.accountId) {                       // choosing an account fixes the entity, bank and currency it belongs to
    const account = accounts.find((a) => a.id === patch.accountId);
    if (account) { next.entityId = account.legal_entity_id; next.bankId = account.bank_id; next.currency = account.currency_code; }
  }
  return next;
}
