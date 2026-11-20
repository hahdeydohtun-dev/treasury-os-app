"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { accountsFromReport, entitiesFromReport, type AccountRef, type BankRef, type EntityRef } from "@/lib/scope";

export interface GroupRef { id: string; name: string; code?: string }
export interface ScopeOptions { groups: GroupRef[]; entities: EntityRef[]; banks: BankRef[]; accounts: AccountRef[]; loading: boolean; error: string | null }

/**
 * Loads the choices for the Group / Entity / Bank / Account selectors. Every list comes from the backend already limited to what the
 * signed-in user may see; the browser never supplies or widens an entity scope.
 */
export function useScopeOptions(token: string | null | undefined): ScopeOptions {
  const [state, setState] = useState<ScopeOptions>({ groups: [], entities: [], banks: [], accounts: [], loading: true, error: null });
  useEffect(() => {
    if (!token) return;
    let live = true;
    (async () => {
      const [g, e, b, a] = await Promise.allSettled([api.listGroups(token), api.listLegalEntities(token), api.listBanks(token), api.listBankAccounts(token)]);
      let entities: EntityRef[] | null = e.status === "fulfilled" ? e.value : null;
      let accounts: AccountRef[] | null = a.status === "fulfilled" ? a.value : null;
      let banks: BankRef[] = b.status === "fulfilled" ? b.value : [];
      // Reconciliation access does not imply Group/Entity or Banks & Accounts VIEW: fall back to the reconciliation reports for that part.
      if (!entities || !accounts) {
        const [ed, ba] = await Promise.allSettled([api.getReconciliationReport(token, "entity-dashboard", ""), api.getReconciliationReport(token, "bank-accounts", "page_size=200")]);
        if (!entities && ed.status === "fulfilled") entities = entitiesFromReport(ed.value.tables.find((t) => t.key === "entities")?.rows ?? []);
        if (!accounts && ba.status === "fulfilled" && entities) {
          const built = accountsFromReport(ba.value.tables[0]?.rows ?? [], entities);
          accounts = built.accounts;
          banks = built.banks;
        }
      }
      if (!live) return;
      setState({
        groups: g.status === "fulfilled" ? g.value : [], entities: entities ?? [], banks, accounts: accounts ?? [], loading: false,
        error: entities && accounts ? null : "Unable to load your entities and bank accounts. You may not have access to any reconciliation scope.",
      });
    })();
    return () => { live = false; };
  }, [token]);
  return state;
}
