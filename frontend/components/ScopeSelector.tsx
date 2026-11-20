"use client";

import { accountLabel, accountsForScope, banksForEntity, currenciesOf, entitiesForGroup, nextScope, Scope } from "@/lib/scope";
import type { ScopeOptions } from "@/lib/use-scope-options";

export interface ScopeShow { group?: boolean; entity?: boolean; bank?: boolean; account?: boolean; currency?: boolean }

// Group -> Entity -> Bank -> Account -> Currency. A choice clears anything it makes invalid, so a stale entity/account pair can never be
// submitted. The Group selector appears only when the user can see more than one group. These lists are narrowed for convenience only:
// the backend re-checks the caller's access to whatever is finally submitted.
export default function ScopeSelector({ options, scope, onChange, show = {}, required = {} }: {
  options: ScopeOptions; scope: Scope; onChange: (next: Scope) => void; show?: ScopeShow; required?: ScopeShow;
}) {
  const { groups, entities, banks, accounts } = options;
  const set = (patch: Partial<Scope>) => onChange(nextScope(scope, patch, accounts, entities));
  const entityChoices = entitiesForGroup(entities, scope.groupId);
  const accountChoices = accountsForScope(accounts, scope);
  const bankChoices = banksForEntity(banks, accounts, scope.entityId);
  const currencyChoices = currenciesOf(accountsForScope(accounts, { entityId: scope.entityId, bankId: scope.bankId }));
  const field = (label: string, isRequired: boolean | undefined, control: React.ReactNode) => (
    <label style={{ display: "block" }}>{label}{isRequired ? " *" : ""}<br />{control}</label>
  );

  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
      {show.group !== false && groups.length > 1 && field("Group", required.group,
        <select value={scope.groupId} onChange={(e) => set({ groupId: e.target.value })}>
          <option value="">All groups</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>)}
      {show.entity !== false && field("Entity", required.entity,
        <select value={scope.entityId} onChange={(e) => set({ entityId: e.target.value })}>
          <option value="">{required.entity ? "Choose an entity" : "All authorized"}</option>
          {entityChoices.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>)}
      {show.bank !== false && field("Bank", required.bank,
        <select value={scope.bankId} onChange={(e) => set({ bankId: e.target.value })}>
          <option value="">All banks</option>{bankChoices.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>)}
      {show.account !== false && field("Bank account", required.account,
        <select value={scope.accountId} onChange={(e) => set({ accountId: e.target.value })}>
          <option value="">{required.account ? "Choose a bank account" : "All authorized"}</option>
          {accountChoices.map((a) => <option key={a.id} value={a.id}>{accountLabel(a, banks)}</option>)}
        </select>)}
      {show.currency !== false && field("Currency", required.currency,
        <select value={scope.currency} onChange={(e) => set({ currency: e.target.value })}>
          <option value="">All currencies</option>{currencyChoices.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>)}
    </div>
  );
}
