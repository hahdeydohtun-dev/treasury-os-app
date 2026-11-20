# Stage 5H — Reconciliation Frontend Workspace

Stage 5H delivers the reconciliation experience in the browser, on top of the existing, frozen backend (Stages 5A–5G). It adds **no
backend behaviour**: no matching rule, threshold, eligibility rule, accepted-claim protection, report calculation or adaptive logic changed.
The frontend shows what the backend reports, calls the backend for every action, and always re-reads the backend's state afterwards.

## 1. Workspace and routes

All eight sections share one navigation bar (`components/ReconciliationTabs.tsx`), in the order a Treasury team works through them.

| Route | Section | Purpose |
|---|---|---|
| `/reconciliation` | Overview | Operational dashboard from the Stage 5F report endpoints. Filters: group and bank (narrow the choices), entity, account, currency, period, run status, account status. |
| `/reconciliation/imports` | Statement imports | Upload a bank statement (validate only), review errors, warnings and duplicates, confirm explicitly, see results and history. |
| `/reconciliation/runs` | Runs | Choose the scope from lists (no typing identifiers), pick a period and configuration, review, **create** a run. Creation never executes. |
| `/reconciliation/runs/[id]` | Run detail | Lifecycle, readiness, **confirmed** execute, **confirmed** cancel, status monitoring, results, links to the run's proposals and exceptions. |
| `/reconciliation/match-review` | Match review | Proposals of all six types with status, confidence, adaptive recommendation; accept or reject with confirmation; conflict handling. |
| `/reconciliation/open-items` | Open items | Searchable, filterable work queue; full history; assign, reassign, investigate, comment, evidence, resolve, close, reject, reopen. |
| `/reconciliation/assignments` | Assignments | Workload and ageing of responsibility from the assignment report; link to the unassigned queue. |
| `/reconciliation/reports` | Reports | The nine Stage 5F reports with filters, pagination, drill-down and Excel/PDF export. |
| `/reconciliation/adaptive` | Adaptive matching | Stage 5G settings and learning health (disabled by default). |

Cross-links carry filters as query parameters: `?run=` (match review, open items), `?account=` and `?unassigned=1` (open items).

## 2. Shared building blocks

| File | Role |
|---|---|
| `lib/errors.ts` | Maps an API failure to a plain-language message (403 permission, 409 conflict, 400 invalid state, 404, 422, network) and says whether the screen should reload. It explains refusals; it never decides anything. |
| `lib/lifecycle.ts` | Run lifecycle (`DRAFT → READY → RUNNING → COMPLETED / FAILED / CANCELLED`) and statement-import lifecycle (`UPLOADED → VALIDATING → VALIDATED / READY_FOR_IMPORT → IMPORTING → IMPORTED / PARTIALLY_IMPORTED / FAILED`) as display steps, and the rules for which buttons are offered. |
| `lib/scope.ts`, `lib/use-scope-options.ts`, `components/ScopeSelector.tsx` | Group → Entity → Bank → Account → Currency selection. Choosing one clears anything it invalidates, so a stale entity/account pair cannot be submitted. Lists are narrowed for convenience only. |
| `components/ConfirmDialog.tsx` | Confirmation for every consequential action, showing the scope. Both buttons are disabled while an action is in flight. |
| `components/ReportBlocks.tsx` | Renders report KPIs and tables exactly as received. |

No financial figure is calculated in the browser. The only values the frontend derives are *display* conveniences: the most recent
`latest_completed` date among the rows the backend returned, and narrowing the displayed accounts by a checkbox.

## 3. Backend endpoints consumed

| Area | Endpoints |
|---|---|
| Lookups | `GET /groups`, `/legal-entities`, `/banks`, `/bank-accounts` (each limited by the backend to what the user may see; see section 5 for the fallback) |
| Imports | `GET /excel/templates`, `POST /excel/uploads`, `GET /excel/validation/{batch}`, `POST /excel/imports/{batch}/confirm`, `GET /excel/imports` |
| Runs | `GET/POST /reconciliation/runs`, `GET /reconciliation/runs/{id}`, `POST …/execute`, `POST …/cancel`, `GET /reconciliation/configurations` |
| Match review | `GET /reconciliation/match-proposals` (filters: status, kind, relationship type, run, entity, `order_by`), `…/summary`, `…/{kind}/{id}`, `POST …/accept`, `POST …/reject` |
| Open items | `GET /reconciliation/open-items` (filters below), `…/{id}`, `…/{id}/history`, `…/assignable-users`, `POST …/assign`, `start-investigation`, `comments`, `evidence`, `resolve`, `close`, `reject`, `reopen` |
| Reports | `GET /reconciliation/reports/{report}` and `…/export` for the nine reports |
| Adaptive | `GET/PUT /reconciliation/adaptive/settings`, `GET …/health`, `GET …/explanations` |

Open-item filters used: entity, bank account, currency, run, category, status, assignee, unassigned, age range, minimum amount, sort.

## 4. Workflows and safeguards

**Statement import.** Upload validates only; the validation card shows status, row counts (valid, invalid, warning, duplicate), every
error and warning, and the system's duplicate findings. The *Review and import…* button is enabled only when the backend would accept a
confirmation (`READY_FOR_IMPORT` or `PARTIALLY_IMPORTED`), a dialog states what will be imported, and the result message distinguishes
complete, partial and refused imports. A file whose rows all fail validation ends as `VALIDATED` with no valid rows (not `FAILED`); the page
says so and states why nothing can be imported. Verified in a browser against the database: the upload alone created no statement
transactions; only the confirmation created them.

**Runs.** Creation and execution are separate pages and separate actions. Execute and cancel each need a confirmation that shows entity, bank
account, currency, period and configuration. A second click while a request is in flight is ignored in the page, and the backend remains the
authority (a second execution of a run is refused with 400). Before execution a run has no matching figures (its counters are filled in during
execution), so readiness shows the reconciliation report's count of eligible transactions for the account and period instead.

**Match review.** Accept and reject need a confirmation. After every attempt, successful or not, the proposal and queue are reloaded from the
backend. A 409 (the transaction was accepted in another match) explains exactly that and shows the proposal's real, still-pending state with
the conflict. Non-actionable proposals show the backend's reason and have no accept button; the backend also refuses them.

**Open items.** Resolve, close, reject and reopen need a confirmation showing category, amount and the reason. Every action calls the backend,
which writes the history; the screen shows the status the backend reports afterwards.

**Adaptive matching.** The page shows the effective settings and bounds, learning health (observations are distinct transaction pairs;
superseded decisions and conflicting histories are shown) and that nothing is accepted automatically. There is no control that accepts anything.

## 5. Permissions and entity isolation

The backend is the only authority. The frontend does not hide features pre-emptively; it explains refusals and disables a control only
when the backend's workflow rules say the action does not apply (for example Execute for a run that is not READY).

* **No effective-permissions endpoint exists** (`/auth/me` returns identity only), so the UI cannot know in advance what a user may do. A
  refused action returns 403 and the page says: *you do not have permission to … for this entity*.
* **Selector fallback.** The lookup endpoints need other modules' permissions (`GROUP_ENTITY:VIEW` for entities and groups,
  `BANKS_ACCOUNTS:VIEW` for bank accounts). A user who can work reconciliation but lacks those gets 403 from them, so the selectors are then
  built from the reconciliation reports (entity dashboard and bank accounts), which are limited to the user's authorized entities. In that case banks
  are identified by name, and the Group selector is hidden (`/groups` is not available to that user).
* Statement upload and import need the Excel Data Hub permission; a user without it gets a clear permission message.
* The browser never decides scope: identifiers it sends are re-checked by the backend, which refuses another entity's data with 403 or 404.

## 6. Testing

```bash
# backend: only against the disposable database described in docs/TEST_DATABASE_SAFETY.md
cd backend
export TREASURY_TEST_DATABASE_URL=postgresql+asyncpg://treasury:treasury@localhost:5432/treasury_os_test
export TREASURY_TEST_CONFIRM_DESTRUCTIVE=treasury_os_test
python -m pytest tests/test_stage5h_frontend_contract.py

# frontend
cd frontend && npm test && npx tsc --noEmit && npm run build
```

* `backend/tests/test_stage5h_frontend_contract.py` (24 tests) exercises the exact calls the screens make: upload validates only and import needs
  confirmation; validation failure; duplicates; unauthorized upload and history; run create/execute/cancel/lifecycle/scope; match-review statuses,
  every filter value, accept, reject, non-actionable, 409 and scope; assignment, reassignment history, workflow, scope; reports (filters,
  pagination, exports, entity and group access); adaptive defaults, permissions and the absence of any accept route; and entity isolation of every
  selector source.
* `frontend/tests` (27 tests, vitest): error mapping, lifecycle and button rules, scope narrowing, the report-based selector fallback, the
  confirmation dialog and the navigation, rendered to markup.
* A real-browser walk-through (not part of the repository) drove every workflow against a seeded disposable database and checked database side
  effects directly: 25 checks, including that nothing is imported, executed or accepted before its confirmation.

## 7. Known backend defect found (Stage 5A, not modified)

`annotate_statement_period_overlap` (`bank_statement_service.py`) lists up to five overlapping earlier batch ids in an `import_issues.message`
column that is `varchar(500)`. With **five or more** earlier imports covering the period the message is about 513 characters and the upload fails
with **HTTP 500** (`StringDataRightTruncationError`) instead of returning a warning. Four overlaps work. Pinned by a passing boundary test and a
strict `xfail` test in the contract file (it will fail loudly once fixed, so the marker is removed). **Smallest safe fix:** bound the message to
the column width (list at most three ids, or truncate to 500 characters). Not applied, because Stage 5A is frozen.

## 8. Known limitations and capabilities the backend does not expose

* No effective-permissions endpoint (section 5), so controls are not hidden ahead of time.
* The reports filter by entity, account and currency only; there is no group or bank filter. Group and bank narrow the selection lists.
* Open items have no transaction-date-range filter; age and amount filters are offered instead.
* The statement-validation response has no statement period; the row count is shown as the transaction count.
* There is no run pre-flight endpoint; readiness uses the bank-accounts report's eligible count.
* There is no screen listing a run's suggestions on its own; the run page links to match review filtered by that run.
* Assigning and reassigning happen on the item in Open items; the Assignments page is a read-only view of workload.
* Fallback selectors identify banks by name and entities by name, so two entities with the same name in different groups would be ambiguous.
* Configuration choice lists current, active configurations that can apply; the backend still resolves which one a run uses.
* Execution is synchronous on the backend, so a RUNNING status is rarely visible; the page polls while it is.
* The frontend has no automated browser end-to-end suite in the repository; browser verification was manual and is described above.
