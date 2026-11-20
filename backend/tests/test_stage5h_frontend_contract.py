"""
Stage 5H: the API contract the reconciliation workspace screens depend on, exercised end to end against the real backend, plus the entity
isolation every selector, list and action must keep. These are backend tests of exactly the calls the screens make (the screens add no
business logic of their own); the frontend's own logic is covered by `frontend/tests`.
"""
import pytest
from sqlalchemy import func, select

from app.models.bank_statement import BankStatementTransaction
from app.models.banking import BankAccount
from app.models.entity import LegalEntity
from app.models.excel_hub import ImportBatch
from app.models.rbac import EntityScopeType, TreasuryAction
from app.models.reconciliation import ReconciliationMatchSuggestion as S
from app.models.reconciliation import ReconciliationRun
from tests.conftest import make_xlsx_bytes
from tests.reconciliation_reports_world import build_world, report
from tests.test_bank_statement_ingestion import (
    _login,
    _make_account,
    _make_bank,
    _make_scoped_user,
    _statement_row,
    _upload_and_get_batch,
)
from tests.test_reconciliation_acceptance_conflicts import _accept, _run, _suggestion
from tests.test_reconciliation_data_model import _make_scoped_user as _make_reconciliation_user
from tests.test_reconciliation_match_decisions import MP, _decide, _proposals
from tests.test_reconciliation_open_items import BASE, _headers, _limited_user, _setup

API = "/api/v1"
REJECT = "Customer confirmed this receipt belongs to a different invoice."


async def _statement_user(client, db_session, entity, label):
    user = await _make_scoped_user(db_session, scope_type=EntityScopeType.ENTITY, legal_entity_id=entity.id, label=label)
    await db_session.commit()
    return {"Authorization": f"Bearer {await _login(client, user)}"}


async def _count(db_session, model):
    return (await db_session.execute(select(func.count()).select_from(model))).scalar_one()


# ======================================================================================
# bank statement imports (Stage 5A, through the Excel Data Hub endpoints the screen uses)
# ======================================================================================
async def test_upload_validates_only_and_the_import_needs_an_explicit_confirmation(client, db_session, demo_group_and_entities, cash_event_types):
    _group, entity_a, _b = demo_group_and_entities
    account = await _make_account(db_session, entity_a.id, (await _make_bank(db_session)).id)
    headers = await _statement_user(client, db_session, entity_a, "imp1")
    rows = [_statement_row("Entity A", account.account_number, bank_reference="REF-5H-1"), _statement_row("Entity A", account.account_number, bank_reference="REF-5H-2")]
    uploaded = await _upload_and_get_batch(client, headers, entity_a.id, rows, make_xlsx_bytes)
    assert uploaded.status_code == 201
    batch = uploaded.json()
    assert batch["status"] == "READY_FOR_IMPORT" and batch["total_rows"] == 2 and batch["valid_rows"] == 2 and batch["imported_rows"] == 0
    assert await _count(db_session, BankStatementTransaction) == 0                      # validation created NO bank statement transactions
    detail = (await client.get(f"{API}/excel/validation/{batch['id']}", headers=headers)).json()
    assert detail["status"] == "READY_FOR_IMPORT" and detail["issues"] == []              # the screen's review step reads this
    confirmed = await client.post(f"{API}/excel/imports/{batch['id']}/confirm", headers=headers)
    assert confirmed.status_code == 200 and confirmed.json()["imported_rows"] == 2 and confirmed.json()["batch"]["status"] == "IMPORTED"
    assert await _count(db_session, BankStatementTransaction) == 2                       # only the explicit confirmation imported them
    again = await client.post(f"{API}/excel/imports/{batch['id']}/confirm", headers=headers)
    assert again.status_code == 400                                                       # a finished import cannot be confirmed again


async def test_a_file_that_fails_validation_imports_nothing_and_cannot_be_confirmed(client, db_session, demo_group_and_entities, cash_event_types):
    _group, entity_a, _b = demo_group_and_entities
    account = await _make_account(db_session, entity_a.id, (await _make_bank(db_session)).id)
    headers = await _statement_user(client, db_session, entity_a, "imp2")
    batch = (await _upload_and_get_batch(client, headers, entity_a.id, [_statement_row("Entity A", account.account_number, amount="not-a-number")], make_xlsx_bytes)).json()
    assert batch["status"] == "VALIDATED" and batch["invalid_rows"] == 1 and batch["valid_rows"] == 0      # all-invalid is VALIDATED with no valid rows, not FAILED
    assert {i["severity"] for i in batch["issues"]} == {"ERROR"} and all(i["row_number"] and i["error_code"] and i["message"] for i in batch["issues"])
    assert (await client.post(f"{API}/excel/imports/{batch['id']}/confirm", headers=headers)).status_code == 400
    assert await _count(db_session, BankStatementTransaction) == 0


async def test_duplicates_are_reported_by_the_backend_and_never_imported_twice(client, db_session, demo_group_and_entities, cash_event_types):
    _group, entity_a, _b = demo_group_and_entities
    account = await _make_account(db_session, entity_a.id, (await _make_bank(db_session)).id)
    headers = await _statement_user(client, db_session, entity_a, "imp3")
    rows = [_statement_row("Entity A", account.account_number, bank_reference="REF-DUP-5H")]
    first = (await _upload_and_get_batch(client, headers, entity_a.id, rows, make_xlsx_bytes)).json()
    assert (await client.post(f"{API}/excel/imports/{first['id']}/confirm", headers=headers)).status_code == 200
    second = (await _upload_and_get_batch(client, headers, entity_a.id, rows, make_xlsx_bytes)).json()
    assert "DUPLICATE_TRANSACTION" in {i["error_code"] for i in second["issues"]}         # the code the screen uses to list duplicates
    assert second["status"] == "VALIDATED" and second["valid_rows"] == 0 and second["invalid_rows"] == 1
    assert (await client.post(f"{API}/excel/imports/{second['id']}/confirm", headers=headers)).status_code == 400
    assert await _count(db_session, BankStatementTransaction) == 1                         # exactly one copy exists


async def test_a_user_cannot_upload_or_read_imports_for_an_entity_they_cannot_access(client, db_session, demo_group_and_entities, cash_event_types):
    _group, entity_a, entity_b = demo_group_and_entities
    account_a = await _make_account(db_session, entity_a.id, (await _make_bank(db_session)).id)
    headers_a = await _statement_user(client, db_session, entity_a, "imp4a")
    headers_b = await _statement_user(client, db_session, entity_b, "imp4b")
    mine = (await _upload_and_get_batch(client, headers_a, entity_a.id, [_statement_row("Entity A", account_a.account_number, bank_reference="REF-A-1")], make_xlsx_bytes)).json()
    before = await _count(db_session, ImportBatch)
    refused = await _upload_and_get_batch(client, headers_b, entity_a.id, [_statement_row("Entity A", account_a.account_number, bank_reference="REF-X")], make_xlsx_bytes)
    assert refused.status_code in (403, 404)                                               # B cannot upload into A (the screen sends A's id: the server refuses)
    assert await _count(db_session, ImportBatch) == before
    assert (await client.get(f"{API}/excel/validation/{mine['id']}", headers=headers_b)).status_code in (403, 404)
    assert (await client.post(f"{API}/excel/imports/{mine['id']}/confirm", headers=headers_b)).status_code in (403, 404)
    assert (await client.get(f"{API}/excel/imports", params={"legal_entity_id": str(entity_a.id)}, headers=headers_b)).status_code in (200, 403)
    listed = (await client.get(f"{API}/excel/imports", params={"template_code": "BANK_STATEMENT"}, headers=headers_b)).json()
    assert mine["id"] not in {b["id"] for b in listed}                                     # and B's history never contains A's batch
    assert (await client.get(f"{API}/excel/imports", params={"template_code": "BANK_STATEMENT"}, headers=headers_a)).json()[0]["id"] == mine["id"]


# ======================================================================================
# selectors: Group / Entity / Bank / Account lists are limited to what the user may see
# ======================================================================================
async def test_the_selector_fallback_data_is_limited_to_the_users_own_entities_and_accounts(client, db_session, demo_group_and_entities, cash_event_types):
    """A reconciliation-only user cannot call the entity / bank-account lookups (403), so the screens build their selectors from the
    reconciliation reports. Those must expose nothing outside the user's entities."""
    entity_a, account_a, user_a = await _setup(client, db_session, demo_group_and_entities, "sel_a", "9800000011")
    entity_b, account_b, user_b = await _setup(client, db_session, demo_group_and_entities, "sel_b", "9800000012", entity_index=1)
    ids_a, ids_b = (entity_a.id, account_a.id), (entity_b.id, account_b.id)
    await db_session.commit()
    ha, hb = await _headers(client, user_a), await _headers(client, user_b)
    for headers in (ha, hb):                                                                   # the lookups need other modules' permissions
        assert (await client.get(f"{API}/legal-entities", headers=headers)).status_code == 403
        assert (await client.get(f"{API}/bank-accounts", headers=headers)).status_code == 403
    for headers, (own_entity, own_account), (other_entity, other_account) in ((ha, ids_a, ids_b), (hb, ids_b, ids_a)):
        dashboard = (await client.get(f"{API}/reconciliation/reports/entity-dashboard", headers=headers)).json()
        entity_ids = {r["_drill"]["params"]["legal_entity_id"] for r in next(t for t in dashboard["tables"] if t["key"] == "entities")["rows"]}
        assert entity_ids == {str(own_entity)}                                                  # the entity list the screens offer: only the user's own
        accounts = (await client.get(f"{API}/reconciliation/reports/bank-accounts", params={"page_size": 200}, headers=headers)).json()["tables"][0]["rows"]
        assert {r["id"] for r in accounts} == {str(own_account)} and str(other_account) not in str(accounts) and "bank" in accounts[0]   # accounts: only the user's own, masked
        assert all(r["account"].startswith("*") for r in accounts)
        # and a crafted request for the other entity or account through the same filters is refused
        assert (await client.get(f"{API}/reconciliation/reports/bank-accounts", params={"legal_entity_id": str(other_entity)}, headers=headers)).status_code == 403
        assert (await client.get(f"{API}/reconciliation/reports/bank-accounts", params={"bank_account_id": str(other_account)}, headers=headers)).status_code == 404


async def test_users_who_can_call_the_lookups_only_receive_their_own_scope(client, db_session, demo_group_and_entities, entity_a_scoped_user, group_wide_manager, cash_event_types):
    _group, entity_a, entity_b = demo_group_and_entities
    bank = await _make_bank(db_session)
    acc_a, acc_b = await _make_account(db_session, entity_a.id, bank.id, account_number="1000000001"), await _make_account(db_session, entity_b.id, bank.id, account_number="2000000002")
    ids = (str(entity_a.id), str(entity_b.id), str(acc_a.id), str(acc_b.id))
    await db_session.commit()
    ea, eb, aa, ab = ids
    entity_user = {"Authorization": f"Bearer {await _login(client, entity_a_scoped_user)}"}
    group_user = {"Authorization": f"Bearer {await _login(client, group_wide_manager)}"}
    entities = await client.get(f"{API}/legal-entities", headers=entity_user)
    accounts = await client.get(f"{API}/bank-accounts", headers=entity_user)
    assert entities.status_code in (200, 403) and accounts.status_code in (200, 403)           # the lookups are permission-gated
    if entities.status_code == 200:
        assert {e["id"] for e in entities.json()} == {ea}                                      # and never widen the user's entity scope
    if accounts.status_code == 200:
        assert aa in {a["id"] for a in accounts.json()} and ab not in {a["id"] for a in accounts.json()}
    assert (await client.get(f"{API}/bank-accounts/{ab}", headers=entity_user)).status_code in (403, 404)   # an id cannot be used to reach another entity's account
    granted = await client.get(f"{API}/legal-entities", headers=group_user)
    if granted.status_code == 200:
        assert {ea, eb} <= {e["id"] for e in granted.json()}                                   # group access is a superset, as intended


# ======================================================================================
# reconciliation runs: create, review, execute (separate actions), lifecycle and scope
# ======================================================================================
async def _create_run(client, headers, entity, account, **over):
    payload = {"legal_entity_id": str(entity.id), "bank_account_id": str(account.id), "period_start": "2026-06-01", "period_end": "2026-06-30", **over}
    return await client.post(f"{BASE}/runs", json=payload, headers=headers)


async def test_creating_a_run_does_not_execute_it_and_execution_is_a_separate_explicit_action(client, db_session, demo_group_and_entities, cash_event_types):
    entity, account, user = await _setup(client, db_session, demo_group_and_entities, "run1", "9810000011")
    await db_session.commit()
    headers = await _headers(client, user)
    created = await _create_run(client, headers, entity, account)
    assert created.status_code == 201, created.text
    run = created.json()
    assert run["status"] in ("DRAFT", "READY") and run["started_at"] is None and run["completed_at"] is None and run["suggestion_count"] == 0   # not executed
    assert (await client.get(f"{BASE}/runs/{run['id']}", headers=headers)).json()["status"] == run["status"]
    if run["status"] == "READY":
        executed = await client.post(f"{BASE}/runs/{run['id']}/execute", headers=headers)
        assert executed.status_code == 200 and executed.json()["status"] == "COMPLETED" and executed.json()["started_at"] is not None
        again = await client.post(f"{BASE}/runs/{run['id']}/execute", headers=headers)
        assert again.status_code == 400 and "Only a READY run can be executed" in again.json()["detail"]       # the message the screen shows
        assert (await client.post(f"{BASE}/runs/{run['id']}/cancel", headers=headers)).status_code == 400       # a completed run cannot be cancelled
    else:
        assert (await client.post(f"{BASE}/runs/{run['id']}/execute", headers=headers)).status_code == 400


async def test_a_ready_run_can_be_cancelled_once_and_then_cannot_be_executed(client, db_session, demo_group_and_entities, cash_event_types):
    entity, account, user = await _setup(client, db_session, demo_group_and_entities, "run2", "9810000021")
    await db_session.commit()
    headers = await _headers(client, user)
    run = (await _create_run(client, headers, entity, account)).json()
    cancelled = await client.post(f"{BASE}/runs/{run['id']}/cancel", headers=headers)
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "CANCELLED"
    assert (await client.post(f"{BASE}/runs/{run['id']}/execute", headers=headers)).status_code == 400
    assert (await client.post(f"{BASE}/runs/{run['id']}/cancel", headers=headers)).status_code == 400


async def test_run_creation_validates_the_period_and_the_account_belongs_to_the_entity(client, db_session, demo_group_and_entities, cash_event_types):
    entity, account, user = await _setup(client, db_session, demo_group_and_entities, "run3", "9810000031")
    other_entity, other_account, _ou = await _setup(client, db_session, demo_group_and_entities, "run3b", "9810000032", entity_index=1)
    await db_session.commit()
    headers = await _headers(client, user)
    assert (await _create_run(client, headers, entity, account, period_start="2026-06-30", period_end="2026-06-01")).status_code in (400, 422)
    mismatched = await _create_run(client, headers, entity, other_account)                  # my entity, someone else's account
    assert mismatched.status_code in (400, 403, 404, 422)
    foreign = await _create_run(client, headers, other_entity, other_account)                # someone else's entity
    assert foreign.status_code in (403, 404)
    assert (await _count(db_session, ReconciliationRun)) == 0                                  # nothing was created by any refused request


async def test_runs_are_invisible_to_other_entities_in_lists_details_and_actions(client, db_session, demo_group_and_entities, cash_event_types):
    entity_a, account_a, user_a = await _setup(client, db_session, demo_group_and_entities, "run4a", "9810000041")
    _eb, _ab, user_b = await _setup(client, db_session, demo_group_and_entities, "run4b", "9810000042", entity_index=1)
    await db_session.commit()
    ha, hb = await _headers(client, user_a), await _headers(client, user_b)
    run = (await _create_run(client, ha, entity_a, account_a)).json()
    assert run["id"] in {r["id"] for r in (await client.get(f"{BASE}/runs", headers=ha)).json()}
    assert run["id"] not in {r["id"] for r in (await client.get(f"{BASE}/runs", headers=hb)).json()}
    crafted = await client.get(f"{BASE}/runs", params={"legal_entity_id": str(entity_a.id)}, headers=hb)   # B asks for A's runs by entity id
    assert crafted.status_code == 403 or run["id"] not in {r["id"] for r in crafted.json()}
    assert (await client.get(f"{BASE}/runs/{run['id']}", headers=hb)).status_code in (403, 404)
    assert (await client.post(f"{BASE}/runs/{run['id']}/execute", headers=hb)).status_code in (403, 404)
    assert (await client.post(f"{BASE}/runs/{run['id']}/cancel", headers=hb)).status_code in (403, 404)
    assert (await client.get(f"{BASE}/runs/{run['id']}", headers=ha)).json()["status"] == run["status"]      # untouched by B's attempts


# ======================================================================================
# match review: statuses, decisions, non-actionable proposals, conflicts, scope
# ======================================================================================
async def test_match_review_separates_pending_accepted_and_rejected_and_all_proposal_types(client, db_session, demo_group_and_entities, cash_event_types):
    w = await build_world(client, db_session, demo_group_and_entities, "mr1", "9820000011")
    h = w["headers"]
    pending = await _proposals(client, h)
    accepted = (await client.get(MP, params={"status": ["ACCEPTED"]}, headers=h)).json()
    rejected = (await client.get(MP, params={"status": ["REJECTED"]}, headers=h)).json()
    assert {p["status"] for p in pending} == {"PENDING"} and {p["status"] for p in accepted} == {"ACCEPTED"} and {p["status"] for p in rejected} == {"REJECTED"}
    assert not ({p["id"] for p in pending} & {p["id"] for p in accepted + rejected})                # the three views never overlap
    assert str(w["s2"]) in {p["id"] for p in pending} and str(w["s1"]) in {p["id"] for p in accepted} and str(w["s3"]) in {p["id"] for p in rejected}
    assert {p["kind"] for p in accepted} == {"SUGGESTION", "GROUP"}                                 # one-to-one suggestions and grouped proposals are both listed
    groups = (await client.get(MP, params={"status": ["ACCEPTED"], "kind": "GROUP", "relationship_type": "INTERNAL_TRANSFER"}, headers=h)).json()
    assert [g["id"] for g in groups] == [str(w["t1"])] and groups[0]["kind"] == "GROUP"            # the type filter the screen offers
    only_one_to_many = (await client.get(MP, params={"status": ["ACCEPTED"], "relationship_type": "ONE_TO_MANY"}, headers=h)).json()
    assert [g["id"] for g in only_one_to_many] == [str(w["g1"])]
    by_run = (await client.get(MP, params={"status": ["PENDING", "ACCEPTED", "REJECTED"], "run_id": str(w["run"])}, headers=h)).json()
    assert len(by_run) >= 5 and (await client.get(MP, params={"run_id": "00000000-0000-0000-0000-000000000001"}, headers=h)).json() == []


async def test_accepting_and_rejecting_eligible_proposals_refreshes_to_the_backends_real_state(client, db_session, demo_group_and_entities, cash_event_types):
    w = await build_world(client, db_session, demo_group_and_entities, "mr2", "9820000021")
    h = w["headers"]
    s4a, s4b = await _fresh_pending_pair(db_session, w, "mr2")
    accepted = await _accept(client, h, "SUGGESTION", str(s4a))
    assert accepted.status_code == 200 and accepted.json()["status"] == "ACCEPTED"
    detail = (await client.get(f"{MP}/SUGGESTION/{s4a}", headers=h)).json()
    assert detail["status"] == "ACCEPTED" and detail["decision"]["decision"] == "ACCEPTED"           # the screen reloads this after a decision
    assert str(s4a) not in {p["id"] for p in await _proposals(client, h)}                           # and it has left the awaiting-decision queue
    assert (await _decide(client, h, "SUGGESTION", str(s4b), "reject", "short")).status_code in (400, 422)   # a rejection needs a real reason
    rejected = await _decide(client, h, "SUGGESTION", str(s4b), "reject", REJECT)
    assert rejected.status_code == 200 and rejected.json()["status"] == "REJECTED"
    assert (await client.get(f"{MP}/SUGGESTION/{s4b}", headers=h)).json()["status"] == "REJECTED"
    repeat = await _accept(client, h, "SUGGESTION", str(s4a))                                         # repeating a decision is idempotent
    assert repeat.status_code == 200 and repeat.json()["already_decided"] is True


async def _fresh_pending_pair(db_session, w, label):
    """Two further decidable suggestions in the world's run (their own bank and ledger rows)."""
    from tests.test_reconciliation_acceptance_conflicts import _bank, _ledger

    run = await db_session.get(ReconciliationRun, w["run"])
    entity, account = await db_session.get(LegalEntity, w["entity"]), await db_session.get(BankAccount, w["account"])
    out = []
    for n in (1, 2):
        out.append((await _suggestion(db_session, run, await _bank(db_session, entity, account, f"{label}-NB{n}", amount="150", row=40 + n, txn_date="2026-06-12"),
                                      await _ledger(db_session, entity, account, f"{label}-NL{n}", amount="150", event_date="2026-06-12"))).id)
    await db_session.commit()
    return out


async def test_non_actionable_proposals_cannot_be_accepted_and_say_why(client, db_session, demo_group_and_entities, cash_event_types):
    from tests.test_reconciliation_acceptance_conflicts import _bank, _ledger

    w = await build_world(client, db_session, demo_group_and_entities, "mr3", "9820000031")
    h = w["headers"]
    run, account = await db_session.get(ReconciliationRun, w["run"]), await db_session.get(BankAccount, w["account"])
    entity = await db_session.get(LegalEntity, w["entity"])
    review = await _suggestion(db_session, run, await _bank(db_session, entity, account, "mr3-RB", amount="90", row=60, txn_date="2026-06-12"),
                               await _ledger(db_session, entity, account, "mr3-RL", amount="90", event_date="2026-06-12"),
                               confidence="62", reason="[review] Exact amount; no usable reference match.")
    await db_session.commit()
    detail = (await client.get(f"{MP}/SUGGESTION/{review.id}", headers=h)).json()
    assert detail["status"] == "PENDING" and detail["not_decidable_reason"]                         # the screen shows this and hides the buttons
    assert str(review.id) not in {p["id"] for p in await _proposals(client, h)}                    # it is not in the decision queue
    assert (await _accept(client, h, "SUGGESTION", str(review.id))).status_code == 400              # and the backend refuses it regardless of the UI
    assert (await client.get(f"{MP}/SUGGESTION/{review.id}", headers=h)).json()["status"] == "PENDING"


async def test_a_conflicting_acceptance_returns_409_and_the_other_proposal_stays_pending(client, db_session, demo_group_and_entities, cash_event_types):
    from app.models.treasury_transaction import TreasuryTransaction

    w = await build_world(client, db_session, demo_group_and_entities, "mr4", "9820000041")
    h = w["headers"]
    first = await db_session.get(S, w["s2"])
    bank, ledger = await db_session.get(BankStatementTransaction, first.bank_statement_transaction_id), await db_session.get(TreasuryTransaction, first.treasury_transaction_id)
    rival_run = await _run(db_session, await db_session.get(LegalEntity, w["entity"]), await db_session.get(BankAccount, w["account"]))
    rival = await _suggestion(db_session, rival_run, bank, ledger, confidence="90")                 # the same pair, proposed again in another run
    await db_session.commit()
    assert (await _accept(client, h, "SUGGESTION", str(w["s2"]))).status_code == 200
    conflict = await _accept(client, h, "SUGGESTION", str(rival.id))
    assert conflict.status_code == 409                                                               # the screen explains this and reloads the proposal
    refreshed = (await client.get(f"{MP}/SUGGESTION/{rival.id}", headers=h)).json()
    assert refreshed["status"] == "PENDING" and refreshed["acceptance_conflict"]                    # the loser is still pending, with the conflict explained


async def test_another_entitys_user_cannot_view_or_decide_a_proposal(client, db_session, demo_group_and_entities, cash_event_types):
    a = await build_world(client, db_session, demo_group_and_entities, "mr5a", "9820000051", entity_index=0)
    b = await build_world(client, db_session, demo_group_and_entities, "mr5b", "9820000052", entity_index=1)
    ha, hb = a["headers"], b["headers"]
    assert str(a["s2"]) not in {p["id"] for p in await _proposals(client, hb)} and str(b["s2"]) not in {p["id"] for p in await _proposals(client, ha)}
    assert (await client.get(f"{MP}/SUGGESTION/{a['s2']}", headers=hb)).status_code in (403, 404)
    assert (await _accept(client, hb, "SUGGESTION", str(a["s2"]))).status_code in (403, 404)
    assert (await _decide(client, hb, "SUGGESTION", str(a["s2"]), "reject", REJECT)).status_code in (403, 404)
    assert (await client.get(f"{MP}/SUGGESTION/{a['s2']}", headers=ha)).json()["status"] == "PENDING"   # B's attempts changed nothing
    assert (await client.get(MP, params={"legal_entity_id": str(a["entity"])}, headers=hb)).status_code in (200, 403)


# ======================================================================================
# open items: assignment, reassignment with history, investigation workflow, scope
# ======================================================================================
async def _first_item(client, w):
    items = (await client.get(f"{BASE}/open-items", params={"status": ["OPEN"]}, headers=w["headers"])).json()
    assert items
    return items[0]["id"]


async def test_assignment_and_reassignment_keep_the_full_history_and_reject_foreign_assignees(client, db_session, demo_group_and_entities, cash_event_types):
    w = await build_world(client, db_session, demo_group_and_entities, "oi1", "9830000011")
    other = await build_world(client, db_session, demo_group_and_entities, "oi1b", "9830000012", entity_index=1)
    colleague_one = await _make_reconciliation_user(db_session, scope_type=EntityScopeType.ENTITY, legal_entity_id=w["entity"], label="oi1-c1")
    colleague_two = await _make_reconciliation_user(db_session, scope_type=EntityScopeType.ENTITY, legal_entity_id=w["entity"], label="oi1-c2")
    c1, c2 = colleague_one.id, colleague_two.id
    await db_session.commit()
    h, item = w["headers"], await _first_item(client, w)
    assignable = {u["id"] for u in (await client.get(f"{BASE}/open-items/assignable-users", params={"legal_entity_id": str(w["entity"])}, headers=h)).json()}
    assert {str(c1), str(c2)} <= assignable and str(other["user_id"]) not in assignable            # only people authorized for THIS entity are offered
    first = await client.post(f"{BASE}/open-items/{item}/assign", json={"assignee_user_id": str(c1), "reason": "owns this account"}, headers=h)
    assert first.status_code == 200 and first.json()["assigned_to_user_id"] == str(c1)
    second = await client.post(f"{BASE}/open-items/{item}/assign", json={"assignee_user_id": str(c2), "reason": "covering while away"}, headers=h)
    assert second.status_code == 200 and second.json()["assigned_to_user_id"] == str(c2)
    history = (await client.get(f"{BASE}/open-items/{item}/history", headers=h)).json()
    events = [(e["event_type"], e.get("assignee_user_id")) for e in history if e["event_type"] in ("ASSIGNED", "REASSIGNED")]
    assert [e[0] for e in events] == ["ASSIGNED", "REASSIGNED"] and [e[1] for e in events] == [str(c1), str(c2)]   # nothing was overwritten
    foreign = await client.post(f"{BASE}/open-items/{item}/assign", json={"assignee_user_id": str(other["user_id"]), "reason": "wrong entity"}, headers=h)
    assert foreign.status_code in (400, 403, 404, 422)                                               # an unauthorized person cannot be assigned
    assert (await client.get(f"{BASE}/open-items/{item}", headers=h)).json()["assigned_to_user_id"] == str(c2)


async def test_investigation_notes_and_the_resolve_close_reopen_workflow_are_recorded_by_the_backend(client, db_session, demo_group_and_entities, cash_event_types):
    w = await build_world(client, db_session, demo_group_and_entities, "oi2", "9830000021")
    h, item = w["headers"], await _first_item(client, w)
    url = f"{BASE}/open-items/{item}"
    assert (await client.post(f"{url}/start-investigation", json={}, headers=h)).json()["status"] == "UNDER_REVIEW"
    assert (await client.post(f"{url}/comments", json={"note": "Called the bank; awaiting their reply."}, headers=h)).status_code == 200
    assert (await client.post(f"{url}/close", json={"note": "too early"}, headers=h)).status_code == 400                    # cannot close an item that is not resolved
    assert (await client.post(f"{url}/resolve", json={"reason": "x"}, headers=h)).status_code in (400, 422)                  # a real reason is required
    assert (await client.post(f"{url}/resolve", json={"reason": "Bank confirmed a timing difference; cleared next day."}, headers=h)).json()["status"] == "RESOLVED"
    assert (await client.post(f"{url}/close", json={"note": "Verified."}, headers=h)).json()["status"] == "CLOSED"
    assert (await client.post(f"{url}/reopen", json={"reason": "A second related payment appeared."}, headers=h)).json()["status"] == "OPEN"
    types = [e["event_type"] for e in (await client.get(f"{url}/history", headers=h)).json()]
    assert types[0] == "CREATED" and {"INVESTIGATION_STARTED", "COMMENT", "RESOLVED", "CLOSED", "REOPENED"} <= set(types)    # the full audit trail
    assert (await client.get(url, headers=h)).json()["status"] == "OPEN"                                                      # the screen shows this, not what it expected


async def test_open_items_are_invisible_and_untouchable_for_other_entities(client, db_session, demo_group_and_entities, cash_event_types):
    a = await build_world(client, db_session, demo_group_and_entities, "oi3a", "9830000031", entity_index=0)
    b = await build_world(client, db_session, demo_group_and_entities, "oi3b", "9830000032", entity_index=1)
    item = await _first_item(client, a)
    hb = b["headers"]
    listed = (await client.get(f"{BASE}/open-items", params={"status": ["OPEN", "UNDER_REVIEW", "RESOLVED", "CLOSED", "REJECTED"]}, headers=hb)).json()
    assert item not in {i["id"] for i in listed}
    for method, path, body in (("get", "", None), ("get", "/history", None), ("post", "/start-investigation", {}), ("post", "/comments", {"note": "intrusion"}),
                               ("post", "/assign", {"assignee_user_id": str(b["user_id"]), "reason": "intrusion attempt"}), ("post", "/reject", {"reason": "intrusion attempt"})):
        resp = await (client.get(f"{BASE}/open-items/{item}{path}", headers=hb) if method == "get" else client.post(f"{BASE}/open-items/{item}{path}", json=body, headers=hb))
        assert resp.status_code in (403, 404), (path, resp.status_code)
    mine = (await client.get(f"{BASE}/open-items/{item}", headers=a["headers"])).json()
    assert mine["status"] == "OPEN" and mine["assigned_to_user_id"] is None                          # nothing changed


# ======================================================================================
# reports: filters, pagination, exports, entity and group access
# ======================================================================================
async def test_reports_support_filters_pagination_exports_and_keep_entity_scope(client, db_session, demo_group_and_entities, cash_event_types):
    from app.models.rbac import EntityScopeType as ScopeType

    group, _ea, _eb = demo_group_and_entities
    a = await build_world(client, db_session, demo_group_and_entities, "rp1a", "9840000011", entity_index=0)
    b = await build_world(client, db_session, demo_group_and_entities, "rp1b", "9840000012", entity_index=1)
    group_user = await _make_scoped_user(db_session, scope_type=ScopeType.GROUP_WIDE, group_id=group.id, label="rp1-g")
    await db_session.commit()
    gh = {"Authorization": f"Bearer {await _login(client, group_user)}"}
    ha = a["headers"]
    for name in ("overview", "run-summary", "matching-performance", "exceptions", "ageing", "assignment", "bank-accounts", "entity-dashboard", "group-dashboard"):
        resp = await report(client, ha, name)
        assert resp.status_code == 200, name
        body = resp.json()
        assert body["scope"]["entities"] == [f"{a['entity_name']} ({a['entity_code']})"] and b["entity_name"] not in str(body)      # entity A sees only A
    paged = (await report(client, ha, "exceptions", page_size=2, page=2)).json()["tables"][0]
    assert paged["page"] == 2 and paged["page_size"] == 2 and paged["total_rows"] == 5 and len(paged["rows"]) == 2
    assert (await report(client, ha, "exceptions", currency_code="USD")).json()["tables"][0]["total_rows"] == 1                    # a filter the screen sends
    assert (await report(client, ha, "exceptions", legal_entity_id=str(b["entity"]))).status_code == 403                           # crafted entity id: refused
    assert (await report(client, ha, "bank-accounts", bank_account_id=str(b["account"]))).status_code == 404                       # crafted account id: refused
    for fmt in ("xlsx", "pdf"):
        ok = await client.get(f"{API}/reconciliation/reports/run-summary/export", params={"format": fmt, "date_from": "2026-06-01", "date_to": "2026-06-30"}, headers=ha)
        assert ok.status_code == 200 and b["entity_name"].encode() not in ok.content
        denied = await client.get(f"{API}/reconciliation/reports/run-summary/export", params={"format": fmt, "legal_entity_id": str(b["entity"])}, headers=ha)
        assert denied.status_code == 403                                                                                              # exports obey the same scope
    group_body = (await report(client, gh, "group-dashboard")).json()
    assert {r["entity"] for r in group_body["tables"][1]["rows"]} == {a["entity_name"], b["entity_name"]}                            # group access sees both


# ======================================================================================
# adaptive administration: disabled by default, permissions, and no way to accept anything
# ======================================================================================
async def test_adaptive_matching_is_disabled_by_default_and_only_a_configure_permission_can_change_it(client, db_session, demo_group_and_entities, cash_event_types):
    entity, account, user = await _setup(client, db_session, demo_group_and_entities, "ad1", "9850000011")
    viewer = await _limited_user(db_session, entity.id, [TreasuryAction.VIEW], "ad1-viewer")
    await db_session.commit()
    h, vh = await _headers(client, user), await _headers(client, viewer)
    q = {"legal_entity_id": str(entity.id), "bank_account_id": str(account.id)}
    body = (await client.get(f"{API}/reconciliation/adaptive/settings", params=q, headers=vh)).json()
    assert body["settings"]["enabled"] is False and body["disabled_by_default"] is True and body["automatic_acceptance"] is False
    assert body["settings"]["scope"] == "account" and "one-to-one" in body["scope_note"]
    assert (await client.put(f"{API}/reconciliation/adaptive/settings", json={**q, "settings": {"enabled": True}}, headers=vh)).status_code == 403
    assert (await client.get(f"{API}/reconciliation/adaptive/settings", params=q, headers=vh)).json()["settings"]["enabled"] is False
    saved = await client.put(f"{API}/reconciliation/adaptive/settings", json={**q, "settings": {"enabled": True, "min_evidence": 6}}, headers=h)
    assert saved.status_code == 200 and saved.json()["settings"]["enabled"] is True and saved.json()["configuration_version"] == 1
    health = (await client.get(f"{API}/reconciliation/adaptive/health", params=q, headers=vh)).json()
    assert {"decisions_scanned", "eligible", "repeated_decisions_superseded", "pairs_with_conflicting_dispositions"} <= set(health["evidence"])


def test_the_adaptive_api_offers_no_way_to_accept_reject_or_decide_anything():
    from app.main import app

    paths = {(p, m) for r in app.routes if "/reconciliation/adaptive" in getattr(r, "path", "") for p in [r.path] for m in (getattr(r, "methods", set()) or set()) - {"HEAD", "OPTIONS"}}
    assert paths == {("/api/v1/reconciliation/adaptive/settings", "GET"), ("/api/v1/reconciliation/adaptive/settings", "PUT"),
                     ("/api/v1/reconciliation/adaptive/health", "GET"), ("/api/v1/reconciliation/adaptive/explanations", "GET")}
    assert not any(word in p for p, _m in paths for word in ("accept", "reject", "decide", "approve"))


# ======================================================================================
# KNOWN BACKEND DEFECT in frozen Stage 5A, found while verifying the import screen in a browser (documented, NOT fixed here)
# ======================================================================================
async def _import_distinct_statements(client, headers, entity, account_number, count):
    """`count` confirmed imports for the same account and period, each with different rows (so none is a duplicate of another)."""
    for n in range(count):
        rows = [_statement_row("Entity A", account_number, bank_reference=f"OVL-{n}", amount=str(1000 + n))]
        batch = (await _upload_and_get_batch(client, headers, entity.id, rows, make_xlsx_bytes)).json()
        assert (await client.post(f"{API}/excel/imports/{batch['id']}/confirm", headers=headers)).status_code == 200


async def test_a_statement_overlapping_four_earlier_imports_uploads_with_an_overlap_warning(client, db_session, demo_group_and_entities, cash_event_types):
    _group, entity_a, _b = demo_group_and_entities
    account = await _make_account(db_session, entity_a.id, (await _make_bank(db_session)).id)
    headers = await _statement_user(client, db_session, entity_a, "ovl4")
    await _import_distinct_statements(client, headers, entity_a, account.account_number, 4)
    resp = await _upload_and_get_batch(client, headers, entity_a.id, [_statement_row("Entity A", account.account_number, bank_reference="OVL-NEW", amount="5000")], make_xlsx_bytes)
    assert resp.status_code == 201
    warning = next(i for i in resp.json()["issues"] if i["error_code"] == "STATEMENT_PERIOD_OVERLAP")
    assert warning["severity"] == "WARNING" and len(warning["message"]) <= 500


@pytest.mark.xfail(strict=True, reason=(
    "KNOWN STAGE 5A DEFECT: annotate_statement_period_overlap lists up to 5 overlapping batch ids in an import_issues.message column that is "
    "varchar(500); with five or more earlier imports covering the period the message is ~513 characters and the upload fails with HTTP 500 "
    "(StringDataRightTruncationError) instead of returning a warning. Smallest safe fix: bound the message to the column width (for example list "
    "at most three batch ids, or shorten it to 500 characters). Remove this marker when fixed."))
async def test_a_statement_overlapping_five_earlier_imports_uploads_with_an_overlap_warning(client, db_session, demo_group_and_entities, cash_event_types):
    _group, entity_a, _b = demo_group_and_entities
    account = await _make_account(db_session, entity_a.id, (await _make_bank(db_session)).id)
    headers = await _statement_user(client, db_session, entity_a, "ovl5")
    await _import_distinct_statements(client, headers, entity_a, account.account_number, 5)
    resp = await _upload_and_get_batch(client, headers, entity_a.id, [_statement_row("Entity A", account.account_number, bank_reference="OVL-NEW", amount="5000")], make_xlsx_bytes)
    assert resp.status_code == 201                       # today this raises / returns 500 instead
    warning = next(i for i in resp.json()["issues"] if i["error_code"] == "STATEMENT_PERIOD_OVERLAP")
    assert len(warning["message"]) <= 500


async def test_every_proposal_type_filter_the_screen_offers_is_accepted_by_the_backend(client, db_session, demo_group_and_entities, cash_event_types):
    w = await build_world(client, db_session, demo_group_and_entities, "mr6", "9820000061")
    every = {"status": ["PENDING", "ACCEPTED", "REJECTED"]}
    for relationship in ("ONE_TO_MANY", "MANY_TO_ONE", "BATCH", "INTERNAL_TRANSFER", "FX_MATCH"):      # the five group types in the match-review filter
        resp = await client.get(MP, params={**every, "kind": "GROUP", "relationship_type": relationship}, headers=w["headers"])
        assert resp.status_code == 200 and all(p["kind"] == "GROUP" for p in resp.json()), relationship
    one_to_one = await client.get(MP, params={**every, "kind": "SUGGESTION"}, headers=w["headers"])
    assert one_to_one.status_code == 200 and one_to_one.json() and all(p["kind"] == "SUGGESTION" for p in one_to_one.json())
