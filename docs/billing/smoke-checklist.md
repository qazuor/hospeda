# New-system smoke checklist

Manual smoke for the new billing verticals system (HOS-1352, piece `B13a`, GATE:SMOKE).
Covers what the design declares non-simulable (B/20 §5.1): a real checkout on the application
page, Mercado Pago emails to the customer, edge cache and revalidation at Cloudflare, and the
actual cron schedules on the first day.

The labels `status-needs-smoke-staging` and `status-needs-smoke-prod` go **only on HOS-1352**,
never on the piece issue (GATE:M1).

## Scope

This checklist covers what the design declares non-simulable (B/20 §5.1): a real checkout on the
application page, Mercado Pago transactional emails to the customer, edge cache and revalidation
at Cloudflare, and the actual cron schedules on the first day. It does **not** replace end-to-end
or unit tests — it is a manual smoke run on a live environment.

Each later phase adds its own items to this checklist (GATE:FP.2).

## How to use this checklist

Each part is executed in its own environment and signed off separately.

- **Part 1 (staging)** is executed inside the cutover rehearsal ([PASO:0](../../.specs/HOS-1352-billing-verticals-redesign/spec-consolidada/30-el-corte.md#paso-0),
  [GATE:M3](../../.specs/HOS-1352-billing-verticals-redesign/spec-consolidada/30-el-corte.md#gate-m3)). Before merging any PR that touches billing to
  `staging`, run the relevant staging items (CLAUDE.md).
- **Part 2 (production)** is executed in step 5c of the cutover, after step 5. It is run **only
  by the owner**, with their card and an amount approved in advance. Its observation — together
  with the M5 condition (first real charge from a post-cutover account and seven days of clean
  sweeps) — is what retires `status-needs-smoke-prod` on HOS-1352 (GATE:M5).

Sign off each part by filling the table at the end of that part. Leave fields blank if not yet
available.

## Smoke scope rule (HOS-2134)

A billing change does **not** re-run this whole checklist. Smoke only:

1. **What the change touched**: the steps whose area the diff modifies.
2. **The `sólo MP real` and `sólo entorno real` steps that run through that area**: no e2e can
   see them.

A step marked `e2e:` is **not** repeated by hand when the PR's `E2E P0 Suite` check is green. A
`(nocturno)` mark only counts once the nightly run after the merge is green; until then, smoke
that step if the change touched it. `en curso` and `hueco` steps are smoked by hand whenever the
change touches their area, exactly as before.

Each step carries one **Coverage** line with one of these marks:

| Mark | Meaning |
| --- | --- |
| `e2e: <file>:<test> (PR\|nocturno)` | A Playwright spec under `apps/e2e/tests/` asserts the step against the fake provider. `PR` = the test or its `describe` carries `@p0` or `@clock` (`e2e-pr.yml` runs `e2e:test:p0`); `nocturno` = only `e2e-nightly.yml` runs it. |
| `sólo MP real` | Only real Mercado Pago shows it: the real checkout and its redirect, the real signature, the provider's own emails, real provider reads, or the measured quirks M1–M13 (`packages/payments/src/fake/fake-lists.json`). |
| `sólo entorno real (<service>)` | Only a live environment shows it, and the service is not Mercado Pago: Cloudflare edge, Sentry, the real cron scheduler, Resend delivery, Cloudinary, Google sign-in. |
| `en curso: HOS-NNNN` | A child of HOS-2133 will add the e2e. Smoke it until that child closes. |
| `hueco` | No e2e asserts it and no child covers it yet. |

The marks come from reading each spec in full, not from test names. A spec that only covers part
of a step is listed with what it misses.

## Refunds are smoked in production only (HOS-2302)

Every refund against the provider is executed **only** in Part 2 (production), by owner decision:
the refund of the S36 / DEC-RF-001 admin revocation, the confirmed refund (action 13 of B6), and
addon refunds.

Why: on staging, `POST /v1/payments/<id>/refunds` answers
`401 "Unauthorized use of live credentials"` with the `hospeda-api-staging` token. The sandbox
payment is approved, but the refund is rejected. Measured 2026-11-17 01:48Z on payment
190060396686. The owner decided not to change the staging credentials.

What staging still verifies: the refund up to `REQUESTED` (the refund is requested) and the e2e
(`billing-10-admin-revocation.spec.ts`). A 401 at that step on staging is expected, not a failure,
and is not reported as a bug.

## Part 1 — Staging (cutover rehearsal)

Executed inside the cutover rehearsal on `staging`, with MP sandbox, before merging any billing
touching PR to `staging` (CLAUDE.md). This part is TEST:B13a:14 and TEST:U1:19.

### S1 — Checkout (new account)

- **Preconditions:** MP sandbox configured on `staging`; a test user with no subscription exists.
- **Steps:**
  1. Open the application page on `https://staging.hospeda.com.ar` as the test user.
  2. Complete a checkout through the real MP sandbox (card token or card form).
  3. Wait for the webhook and for the subscription row to appear.
- **Expected:** The subscription row reaches `ACTIVE`; the preapproval is created at MP without a
  provider plan; the delivery for the new account lands in `provider_notification` with its
  channel.
- **Evidence:** `hops psql --target=staging` — read-only query on `subscriptions` and
  `provider_notification` for the last inserted rows.
- **Covers:** TEST:B3:23 (via the small payment of B3.11); TEST:U3:12 (cutover smoke: the probe
  path).
- **Coverage:**
  - Steps 1–2 (real checkout page and card form): `sólo MP real`.
  - Step 3 and `ACTIVE` after the signed notice: `e2e: billing/billing-02-signup-end-to-end.spec.ts:A authorizes in the web checkout and reaches ACTIVE with the signup email (PR)`; the duplicate notice in `e2e: resilience/res-04-webhook-duplicate.spec.ts:accepts two identical signed deliveries and records effects only once (PR)`.
  - Preapproval created without a provider plan: `hueco` (no test checks that `preapproval_plan_id` is absent from the request).
  - Delivery row in `provider_notification` with its channel: `hueco` (no e2e reads that table).

### S2 — Our emails (outbox)

- **Preconditions:** A subscription exists (S1 or any other); the rehearsal rewrites emails to a
  non-delivering mailbox.
- **Steps:** Check the `email_outbox` and `notification_log` tables for emails sent by the new
  system for that subscription.
- **Expected:** Our emails appear in the outbox; our mail leaves before the provider's
  (LISTA:B13).
- **Evidence:** Read-only query on `email_outbox` filtering by `recipient_user_id` and
  `template_name`; confirm the `email_outbox` row exists even though the email does not deliver.
- **Covers:** LISTA:B13 ("nuestro correo sale antes que el del proveedor").
- **Coverage:**
  - Our email in the outbox: `e2e: billing/billing-02-signup-end-to-end.spec.ts:A authorizes in the web checkout and reaches ACTIVE with the signup email (PR)`.
  - Our mail before the provider acts (our side): `e2e: billing/billing-15-cancellation-end-to-end.spec.ts:ACTIVE: S11 from the screen, our email before the provider cancellation, and S12 when the clock reaches the end of service (PR)` and `e2e: billing/billing-10-admin-revocation.spec.ts:ACTIVE revocation shows the full refund and sends our notice before provider cancellation (PR)`. `billing-02` test B does not prove this order: its check only passes when there is no provider call at all.
  - Our mail before the provider's own email: `sólo MP real` (the fake sends no provider email).

### S3 — Self-service cancellation (full path)

- **Preconditions:** An active subscription exists on `staging`.
- **Steps:**
  1. Open **My Subscription** on `https://staging.hospeda.com.ar`.
  2. Trigger the self-service cancellation flow (B8a).
  3. Confirm the cancellation.
- **Expected:** The subscription moves through its transition path to terminal state; a
  cancellation email is enqueued in the outbox.
- **Evidence:** Read-only query on `subscriptions` confirming the final status.
- **Covers:** B8a (the self-service cancellation, hand-on).
- **Coverage:**
  - Steps 1–3, the transition to the terminal state and the enqueued email: `e2e: billing/billing-15-cancellation-end-to-end.spec.ts:ACTIVE: S11 from the screen, our email before the provider cancellation, and S12 when the clock reaches the end of service (PR)`. The grace and suspended paths are in the same spec and in `billing-08-self-cancel.spec.ts` (PR).

### S4 — Renewal notice

- **Preconditions:** An active card subscription exists on `staging` whose Mercado Pago
  preapproval is `authorized`.
- **Steps:**
  1. Trigger `billing-reconciliation-sweep?newCycle=true` on `staging`. The exclusive
     manual trigger answers `202` with a `runId`; read the result from `cron_runs`.
     Confirm that `subscription.next_charge_at` equals the preapproval's
     `next_payment_date` (read-only `GET /preapproval/{id}`).
  2. On a staging test subscription created for this smoke (never a real customer's row), write
     `next_charge_at` 5 days ahead of the AR day, after the sweep and before the next one.
  3. Run the `subscription-renewal-notice` cron on `staging`.
  4. Check the outbox for a `billing.renewal-upcoming` row.
- **Expected:** `subscription.next_charge_at` equals the preapproval's `next_payment_date`; the
  outbox contains a `billing.renewal-upcoming` email with the occurrence
  `sub:<subscriptionId>:renov:-5d:<chargeDay>`.
- **Evidence:** Read-only `GET /preapproval/{id}` and query on `subscriptions` after the sweep;
  read-only query on `email_outbox` filtering by `template_name = 'billing.renewal-upcoming'`.
- **Covers:** HOS-1685 (provider next charge date copy); AC:B13a:13 (renewal notices at 5 and 1 day);
  TEST:B13a:13 (integration).
- **Coverage:**
  - Step 1, `next_charge_at` equals the preapproval date after the `newCycle` sweep: `e2e: billing/billing-09-my-subscription-notices.spec.ts:TEST:B13a:6 TEST:B8b:14 offers changing an ACTIVE plan with the original notices intact (PR)`. The format of a real `next_payment_date`: `sólo MP real`.
  - Steps 2–4, `subscription-renewal-notice` and the `billing.renewal-upcoming` email: `en curso: HOS-2136`.

### S4a — Resumable sweep slicing

- **Preconditions:** Staging test subscriptions are available and no reconciliation sweep is running.
- **Steps:**
  1. Configure a small slice budget in the test harness so one cycle spans 02:10, 03:10 and 04:10.
  2. Kill one slice mid-run, then allow the next scheduled slice to resume.
  3. Read the completed cycle summary from `cron_runs` and confirm the interrupted row was safely retried.
- **Expected:** The cycle reaches `CYCLE_DONE`, preserves completed row/pass progress, and reports its aggregate summary.
- **Evidence:** The three slice records and the final cycle summary in `cron_runs`.
- **Coverage:**
  - All steps: `hueco` (no e2e kills a slice or reads `CYCLE_DONE`; integration covers it in `packages/service-core/test/integration/services/reconciliation-sweep-cycle.test.ts`).
  - The real 02:10, 03:10 and 04:10 schedule: `sólo entorno real (cron scheduler)`.

### S5 — Cloudflare edge cache and revalidation

- **Preconditions:** A listing exists on `staging` with active coverage.
- **Steps:**
  1. Read the listing page and note the `CF-Cache-Status` header.
  2. Change the listing coverage (approve or moderate a change).
  3. Re-read the listing page and verify ISR revalidation.
- **Expected:** The cache serves `HIT` after first read; after a coverage change, `CF-Cache-Status`
  shows `REVALIDATED` or `MISS` and the listing reflects the change.
- **Evidence:** `curl -I https://staging.hospeda.com.ar/<listing-slug>/` before and after the change;
  the listing content reflects the update.
- **Covers:** Cloudflare edge caching; ISR revalidation on coverage change.
- **Coverage:**
  - `CF-Cache-Status` HIT, then REVALIDATED or MISS: `sólo entorno real (Cloudflare)`.
  - A coverage change records a revalidation: `hueco` (`accommodation/acc-02-edit-revalidation.spec.ts` checks `revalidation_log` only after an owner edit, not after a coverage change).

### S6 — Cron schedules on the first day

- **Preconditions:** The billing crons are running on `staging`.
- **Steps:**
  1. Compare the running crons against the manifest at
     `apps/api/src/cron/schedules.manifest.ts`.
  2. Check the Sentry cron monitors for `billing-reconciliation-sweep` and
     `listing-coverage-reconciler`.
- **Expected:** Each cron's schedule matches the manifest; the Sentry monitors exist with the
  correct interval and check-in margin.
- **Evidence:** Screenshot of the Sentry Crons page for the staging environment; the manifest file.
  Sentry monitors: see [Billing cron monitors](./cron-monitors.md#sentry-crons).
- **Covers:** Cron schedule correctness on staging.
- **Coverage:**
  - Running schedules against the manifest and the Sentry monitors: `sólo entorno real (Sentry, cron scheduler)`.

### S7 — Promo redemption: Mercado Pago amount-change email (CT-3)

- **Preconditions:** A «N cobros» code created from the editor at `/clientes/codigos-promocionales`; a card subscription in the Mercado Pago sandbox.
- **Steps:** Redeem the code in My Subscription and reread the Mercado Pago preapproval.
- **Expected:** The 7-bis notice appears on screen, `transaction_amount` is mutated, and Mercado Pago's “El vendedor Hospeda cambió el monto” email reaches the payer (not us).
- **Evidence:** Screenshot of the notice, the preapproval, and the email.
- **Covers:** AC:B9b:12; TEST:B9b:12; CT-3 (`B/14` §2.4).
- **Coverage:**
  - Creating the «N cobros» code: `e2e: admin/adm-14-promo-code-editor.spec.ts:creates with a consequence review and closes without changing its redemption (PR)`.
  - Redeeming it and the 7-bis notice: `e2e: billing/billing-14-promo-redeem-notice.spec.ts:shows the N-charge terms and records three remaining charges (PR)`.
  - `transaction_amount` mutated: `en curso: HOS-2139` (`billing-14` checks only that a rejected code sends no amount change; HOS-2139 must also cover a redemption on a live subscription).
  - Mercado Pago's «cambió el monto» email: `sólo MP real`.

### S8 — A deferred cancellation leaves within minutes (HOS-1955)

- **Preconditions:** A pending card signup on `staging` (MP sandbox); the
  `billing-deferred-cancellation-retry` cron is enabled.
- **Steps:**
  1. Press “Cancelar ese intento” in checkout (S40).
  2. Note the time and the row id (`ABANDONED`).
  3. Wait for `billing.attempt-cancelled-cancel` to become `sent` in `email_outbox`.
  4. Wait for the next `billing-deferred-cancellation-retry` run (minute 4 + 5n).
- **Expected:** The preapproval reads `cancelled` in MP within 10 minutes after the notice was
  `sent`, without running the daily sweep by hand; the cron run has
  `details.retried.confirmed` = 1; exactly one `billing.attempt-cancelled-cancel` row exists for
  that subscription.
- **Evidence:** Read-only `GET /preapproval/{id}`; the job's `cron_runs` row; a query on
  `email_outbox` filtered by `recipient_user_id` and template.
- **Covers:** AC:1955:1, AC:1955:6; the HOS-1955 measurement (29 October: about one hour with
  a manual sweep).
- **Coverage:**
  - Steps 1–2, the button and the `ABANDONED` row: `e2e: billing/billing-17-change-pending-option.spec.ts:TEST:1735:16 changes from monthly to annual after cancelling the pending attempt (PR)`.
  - Step 3, the `billing.attempt-cancelled-cancel` row becomes `sent`: `hueco` (`billing-17` checks that the row exists, never that it is sent).
  - Step 4, `billing-deferred-cancellation-retry` confirms the cancellation (`details.retried.confirmed` = 1) and exactly one email: `hueco` (the retry job runs only in the addon and grant specs).
  - The preapproval reads `cancelled` at MP within 10 minutes: `sólo MP real`.

### S9 — Partner applications: claim notice, claim on verification, rejection

- **Preconditions:** `staging` with a real `HOSPEDA_EMAIL_API_KEY`; two mailboxes controlled by the executor, A (with a Hospeda account) and B (without an account); an admin with `PARTNER_RESOLVE_APPLICATION`; and a third mailbox C for rejection.
- **Steps:** Submit applications for A, B, and C through the public form; approve A and B and reject C through the admin API; open all three emails; open the verification link in B's email.
- **Expected:** A receives “Reclamá tu Partner en Hospeda” with a `/partners/reclamar/#partner=…&secret=…` link; B receives Better Auth verification and, after opening it, B's account owns the Partner with `PARTNER_OWNER`; C receives the rejection communication with the date from which they can apply again and without the reason; no email arrives twice.
- **Evidence:** `hops psql --target=staging`, read-only: A's Partner has a non-null `claim_secret_hash` different from the link secret; the payloads of both `email_outbox` rows contain neither the secret nor the reason; B's Partner `owner_user_id` equals B's account and has a `partner.claimed` event. V7.2 (HOS-1486) covers A's claim-link screen; do not open it in this step.
- **Covers:** AC:V7:4, AC:V7:5; TEST:V7:4, TEST:V7:5.
- **Coverage:**
  - Claim notice to A (subject, link, `claim_secret_hash` differs from the link secret): `hueco`.
  - B owns the Partner after following the verification email: `hueco` (`verticals/v7-partner-claim.spec.ts` claims with a hand-built link and an account created without verification).
  - Rejection email to C with the date and without the reason, and no email sent twice: `hueco` (`admin/adm-15-partner-applications-panel.spec.ts` checks only the `REJECTED` state).
  - Real delivery of the three emails: `sólo entorno real (Resend)`.

### S10 — Partner claim by link

- **Preconditions:** `staging` with a real `HOSPEDA_EMAIL_API_KEY`; mailbox A with a verified Hospeda account and a distinct mailbox B, both controlled by the executor; mailbox C owned by an unverified account, with another approved application, a second session open in another browser, and Google linked; an admin with `PARTNER_RESOLVE_APPLICATION`.
- **Steps:** Submit an application with A and approve it through the admin API; open its notice link in a signed-out browser, sign in as B, and claim; open the same link with another account; open it again after changing one character of the secret; with C, claim its Partner from the password-authenticated session, then try the other session and sign in with Google.
- **Expected:** B owns the Partner with `PARTNER_OWNER` and A is unchanged; the second claim shows «Este Partner ya tiene dueño; si no fuiste vos, escribinos a soporte»; the altered secret shows the nonexistent-Partner state; C becomes verified, its other session stops working within 5 minutes (session-cache window, R-1) and Google can no longer sign in; the sign-in URL never contains the secret.
- **Evidence:** `hops psql --target=staging`, read-only queries: `owner_user_id` and `claim_secret_hash` for the Partner before and after (the hash is unchanged); the `partner.claimed` event with `reason = 'claim_link'` and, for C, `changes` containing `email_verified`, `revoked_session_count`, and `removed_credential_providers`; C's `session` and `account` rows.
- **Covers:** AC:V7:7, AC:V7:8, AC:V7:9; TEST:V7:7, TEST:V7:8, TEST:V7:9, TEST:V7:22.
- **Coverage:**
  - B claims with `PARTNER_OWNER`, the second-claim message, the altered secret and no secret in the sign-in URL: `e2e: verticals/v7-partner-claim.spec.ts:submits PP1, approves, claims, and exposes the Gold page only after MP1 (PR)`. The link is hand-built and `claim_secret_hash` is not re-read.
  - Account C (unverified): becomes verified, its other session stops working and its external credentials are removed: `hueco`.
  - Google can no longer sign in: `sólo entorno real (Google)`.

### V7.3 · Alta directa de Partner (HOS-1487)

- **Preconditions:** `staging` with a real `HOSPEDA_EMAIL_API_KEY`; two mailboxes controlled by the executor; an admin with `PARTNER_MANAGE`.
- **Steps:**
  1. Create a Partner in the admin and enter a claim notice address controlled by the executor.
  2. Verify the claim notice arrives at that address.
  3. Claim the Partner with a different account.
  4. Verify the Partner is owned by the claiming account and the mailbox account received no other email.
- **Expected:** The Partner remains unowned until the link is claimed; the claiming account receives `PARTNER_OWNER`.
- **Covers:** AC:V7:11, AC:V7:12; TEST:V7:11 and TEST:V7:12(a).
- **Coverage:**
  - Steps 1–2, the Partner is created without an owner and exactly one claim notice is queued: `e2e: admin/adm-16-partner-direct-create.spec.ts:creates the Partner without an owner and enqueues one claim notice (PR)`. Real delivery: `sólo entorno real (Resend)`.
  - Steps 3–4, another account claims through the link from that notice: `hueco` (no e2e claims a Partner created from the admin form).

### V7.5 · Acción 6: configurar plan y pago de un Partner (HOS-1489)

- **Preconditions:** `staging` with a claimed Partner, a monthly `partner-silver` option, and a SUPER_ADMIN.
- **Steps:**
  1. Open the Partner detail in the admin at `/clientes/aliados/{id}`, select **Configurar plan y pago**, choose `partner-silver` monthly, and enter a reason. Select **Revisar**; confirm the panel names the Partner, owner, plan, amount and Manual method, while no subscription has been written.
  2. Select **Confirmar**. Confirm one `MANUAL` subscription in `PENDING_AUTHORIZATION`, one `AWAITING` installment, one `partner.billing_configured` event with the actor, Partner and reason, and one unpaid installment notice per SUPER_ADMIN in the outbox.
  3. Register the installment (action 3, MP1, S11 step 2). Confirm the subscription becomes `ACTIVE` and the Partner's plan presence appears in the carousel (Silver) and page (Gold).
  4. Confirm an admin without `partner.configureBilling` does not see the button and receives 403 from `POST …/billing-setup`.
- **Expected:** The action writes only after explicit confirmation and records actor, subject and reason.
- **Evidence:** The preview and POST responses; read-only queries on `subscription`, `manual_payment`, `domain_event` and `email_outbox`.
- **Covers:** AC:V7:17; TEST:V7:18.
- **Coverage:**
  - Step 1, the review panel writes nothing: `e2e: admin/adm-18-partner-billing-setup.spec.ts:writes only after the explicit confirmation and hides the action without its permission (PR)`. It does not check the owner, plan or amount in the panel.
  - Step 2, the `MANUAL` subscription, the `AWAITING` installment and the event: `e2e: admin/adm-18-partner-billing-setup.spec.ts:writes only after the explicit confirmation and hides the action without its permission (PR)`. The unpaid installment notice per SUPER_ADMIN: `hueco`.
  - Step 3, the registered installment gives `ACTIVE` and a Gold page: `e2e: verticals/v7-partner-claim.spec.ts:submits PP1, approves, claims, and exposes the Gold page only after MP1 (PR)`. The carousel presence: `hueco`.
  - Step 4, the button is hidden without the permission: covered by the `adm-18` test above. The 403 from `POST …/billing-setup`: `hueco`.

### S11 — Manual payment installments (HOS-1541, HOS-1542)

- **Preconditions:** HOS-1629 manual signup is deployed on staging; use only a test account and a SUPER_ADMIN. The manual payment path does not call Mercado Pago, except that activation can cancel an inherited Tourist VIP.
- **Steps:**
  1. In the Partner detail, use **Configurar plan y pago** to select a manual plan, review the confirmation panel, and confirm. Verify `PENDING_AUTHORIZATION`, one `AWAITING` installment and one unpaid installment notice per SUPER_ADMIN.
  2. As SUPER_ADMIN, call `GET …/manual-payments`, preview `GET …/{id}/register`, then `POST …/{id}/register` with `proofRef`. Confirm preview effect `S29` and the new date, then `REGISTERED` with actor, time and proof, `ACTIVE`, one `receipt`, one cycle of `next_charge_at`, signup confirmation and publishable coverage.
  3. Set `next_charge_at` in the past on that test row with `hops psql --target=staging` and wait for `manual-installment-open` at minute 13. Confirm a second `AWAITING` installment, `GRACE_PERIOD`, `grace_ends_at` after the plan's grace days and one admin notice. Rerun the job and confirm exact counts remain one installment and one notice for that period.
  4. Register the second installment. Confirm `ACTIVE`, cleared grace and one cycle of date advancement.
  5. Repeat step 3 and declare the new installment unpaid. Confirm `DECLARED_UNPAID`, `SUSPENDED`, the manual payer suspension notice and removal from public coverage.
  6. Confirm an ADMIN without the action permissions receives 403 on both POST routes, a foreign installment receives 404, and declaring unpaid on an `ACTIVE` row receives 409.
  7. Leave a new `AWAITING` installment past `grace_ends_at` and wait for `manual-grace-expiry`. Confirm it becomes `DECLARED_UNPAID`, the subscription becomes `SUSPENDED`, and retrying the job leaves exactly one installment for that period. The payer's suspension email names the overdue installment and does not mention a card. In My Subscription, confirm “Pago pendiente” during grace, “Suspendida” after expiry and “Activa” after MP4.
  8. Preview and register that late payment through `GET` and `POST …/{id}/register-late`. Repeat with a period that has already ended. Confirm the first returns through S7, and the ended period is reimputed to the reactivation period with its next charge date advanced by one cycle. Compare preview results with the persisted row after the GET to confirm no writes.
  9. On a separate manual subscription whose latest installment is `REGISTERED` and covered, preview and register a second transfer through `GET` and `POST …/unallocated`. Confirm the new `UNALLOCATED` row is `REGISTERED`, the mark reason is `COBRO_DUPLICADO` (20), and coverage, subscription state and next charge date are unchanged. Repeat on a `CANCELLED` subscription with a final `DECLARED_UNPAID` installment and on an `ABANDONED` subscription with its first installment `DECLARED_UNPAID`; confirm `COBRO_POSTERIOR_A_LA_BAJA` (2).
- **Expected:** Steps 1–9 reach the stated states, dates, notices, receipts, marks and HTTP responses; MP4 and MP6 previews preserve subscription, installments and marks; retries do not duplicate installments or notices.
- **Evidence:** The API responses, the test subscription and installment rows, receipts, coverage, reconciliation marks, per-admin outbox rows and the `manual-installment-open` and `manual-grace-expiry` cron runs.
- **Covers:** AC:B5:13–19, AC:B5:35; TEST:B5:7, TEST:B5:8 (MP2 and MP3), TEST:B5:9, TEST:B5:10 and the MP5 half of TEST:B5:18; AC:B7:32 (manual path); TEST:B7:20.
- **Coverage:**
  - Step 1: as V7.5 steps 1–2, the same `adm-18` test (PR); the notice per SUPER_ADMIN is a `hueco`.
  - Step 2, the `GET` preview with effect `S29`, the receipt, one cycle of `next_charge_at` and the signup confirmation: `hueco` (the `v7` fixture registers the installment and checks only `ACTIVE`).
  - Step 3, `manual-installment-open` opens the installment and `GRACE_PERIOD` with the plan's grace days: `e2e: billing/billing-18-manual-arrears-cycle.spec.ts:TEST:B7:20 manual installment, clock suspension email, and MP4 S7 (PR)`. The admin notice and the rerun with exact counts: `hueco`.
  - Step 4, registering the second installment before it expires: `hueco`.
  - Step 5, declaring an installment unpaid: `hueco`.
  - Step 6, 403, 404 and 409 on the manual payment routes: `hueco`.
  - Step 7, `manual-grace-expiry` gives `DECLARED_UNPAID`, the suspension email without a card, and «Pago pendiente», «Suspendida» and «Activa»: `e2e: billing/billing-18-manual-arrears-cycle.spec.ts:TEST:B7:20 manual installment, clock suspension email, and MP4 S7 (PR)`. The rerun with exact counts and the overdue installment named in the email: `hueco`.
  - Step 8, register-late in a live period (`S7`): `e2e: billing/billing-18-manual-arrears-cycle.spec.ts:TEST:B7:20 manual installment, clock suspension email, and MP4 S7 (PR)`. The `GET` preview without writes and the ended period carried to the reactivation period: `hueco`.
  - Step 9, unallocated payments with marks 20 and 2: `hueco` (integration only: `packages/service-core/test/integration/services/manual-payment-unallocated.test.ts`).
- **Sign-off:** [ ] Date: ______ Executor: ______ Result: ______ Notes: ______

### S12 — Partner presence and moderation (HOS-1488)

- **Preconditions:** A claimed Partner whose owner has a live Gold plan; an admin with `LISTING_MODERATE` and an admin without it.
- **Steps:**
  1. Open `/es/partners/<slug>/` and the home carousel; confirm the page responds 200 and the logo appears.
  2. In the admin, open the Partner detail and moderate its presence with a reason. Confirm the page responds 404 (not 410), the logo leaves the carousel after purge, and the owner's subscription is unchanged in billing admin.
  3. Lift moderation with a reason and confirm the page returns 200 on the next read.
  4. Confirm an admin without `listing.moderate` does not see the moderation button and receives 403 from `POST …/presence-moderation`.
- **Expected:** The presence is hidden and restored without changing the partner's billing; only an admin with `LISTING_MODERATE` can use the control.
- **Evidence:** Read-only query on `domain_event` for `partner.presence_moderation_changed` and on the Partner moderation bit; the public page's HTTP response code before, during, and after moderation.
- **Covers:** AC:V7:14; TEST:V7:14.
- **Coverage:**
  - Step 1, the page answers 200 and the logo is in the carousel: `hueco`.
  - Step 2, moderation with a reason records the flag and the event: `e2e: admin/adm-17-partner-presence-moderation.spec.ts:moderates and lifts the presence while recording both actions (PR)`. The public 404 (not 410), leaving the carousel and the unchanged subscription: `hueco` (the test Partner has no owner or plan, so it answers 404 anyway).
  - Step 3, the lift: covered by the `adm-17` test above. The page answers 200 again: `hueco`.
  - Step 4, the 403 without `listing.moderate`: `hueco`.
  - Related: the owner's row 22 notice in `e2e: verticals/v8b-partner-presence-row22.spec.ts:shows the notice for absent presence and the moderation reason for moderated presence (PR)`.
- **Sign-off:** [ ] Date: ______ Executor: ______ Result: ______ Notes: ______

### S13 — Partner screens for row 33 and row 34 (HOS-1497)

- **Preconditions:** `staging` with a real `HOSPEDA_EMAIL_API_KEY`; account A that already owns a Partner; a second approved Partner B with an unspent claim link (from the S10 setup); account C with an UNVERIFIED email (sign up and do not follow the verification link) and a second browser profile for C; the web and the API on the same deployment.
- **Steps:**
  1. Signed in as A, open B's claim link and press the claim button.
  2. Confirm the page and the database (read-only) show B is still unclaimed; sign out, sign in as another verified account and claim B with the same link.
  3. Signed in as C (unverified), open `/es/sumate/partner/`, complete the form and submit.
  4. On the row-34 screen, press the resend button; open the new verification email and follow its link; confirm it returns to `/es/sumate/partner/`.
  5. Submit the form again as C.
  6. Repeat step 3 right after verifying, in the same browser, and note whether the first submit still answers with the row-34 screen (session-cache window, R-1).
- **Expected:** A sees «Tu cuenta ya es dueña de un Partner. Cada cuenta administra un solo Partner: el segundo negocio se reclama con otra cuenta. Si necesitás ayuda, escribinos a soporte.» with the support link, and B's claim link still works for another account; C sees «Para postular un Partner primero tenés que verificar el correo de tu cuenta. Todavía no registramos tu postulación.» and the resend button, no application exists for the typed email after step 3, the resend sends a verification email whose link comes back to the application page, and after verifying the submit is accepted (a short delay of up to 5 minutes from the session cache is acceptable and must be noted).
- **Evidence:** `hops psql --target=staging`, read-only: B's `owner_user_id` and `claim_secret_hash` before and after step 1 (unchanged) and after step 2 (`owner_user_id` = the second account); `SELECT count(*) FROM partner_application WHERE lower(email) = lower('<typed email>')` = 0 after step 3 and 1 after step 5; the `email_outbox`/Better Auth verification email for C. No secrets in the sign-off.
- **Covers:** AC:V8b:4, AC:V8b:5; TEST:V8b:4, TEST:V8b:5.
- **Coverage:**
  - Steps 1–2, row 33 and the link left for another account: `e2e: verticals/v8b-partner-claim-row33.spec.ts:shows row 33 and leaves the claim link available to another account (PR)`.
  - Steps 3–6, row 34 for an unverified account, the resend and the accepted submit after verifying: `hueco`.
  - The verification email delivered: `sólo entorno real (Resend)`.
- **Sign-off:** [ ] Date: ______ Executor: ______ Result: ______ Notes: ______

### S14 — Empty a Partner presence on request (HOS-1498)

- **Preconditions:** `staging` with Cloudinary configured; a claimed test Partner with a live billing subscription; a SUPER_ADMIN or ADMIN with `partner.emptyPresence`; the owner's account has completed step 1 of the manual account closure and no longer holds the Partner page key.
- **Steps:**
  1. Upload a test logo manually to the real Cloudinary account under `hospeda/…`, then set that URL as the test Partner's `logo_url`. Record the URL privately for the asset check.
  2. Open the Partner detail in the admin and choose **Vaciar presencia**. Confirm the dialog names the Partner and says its content is deleted and does not come back; enter the owner's request as the reason and confirm.
  3. Check the recorded Cloudinary URL and confirm it now returns 404.
  4. Open the Partner's public page through the public site and confirm it returns 404 past the edge. Use the cache handling from S5; the owner has already lost the page key, so do not infer this result from an account that still has it.
  5. With read-only `hops psql --target=staging`, inspect the Partner's `domain_event`: confirm type `partner.presence_emptied`, actor and reason. Do not select or include the logo URL in the evidence.
  6. Confirm the owner's subscription and payment state are unchanged. Continue the manual account closure with action 24 and confirm the Partner presence no longer blocks it.
- **Expected:** The real Cloudinary asset is gone; the public Partner page is 404 after edge revalidation; the event records actor and reason without exposing the URL; billing remains unchanged; and action 24 can proceed.
- **Evidence:** Cloudinary's 404 response; public page response after the S5 cache procedure; read-only Partner, `domain_event` and billing queries with no logo URL; action 24 preview and result.
- **Covers:** AC:V8b:6; TEST:V8b:6 (real provider through this staging smoke).
- **Coverage:**
  - Step 2 and step 5, the dialog, the reason, the emptied content and the `partner.presence_emptied` event with actor and reason: `e2e: admin/adm-19-partner-empty-presence.spec.ts:names the irreversible action and empties the Partner presence only after confirmation (PR)`. The event is not checked for the absence of the logo URL.
  - Steps 1 and 3, the real Cloudinary asset returns 404: `sólo entorno real (Cloudinary)`.
  - Step 4, the public page answers 404: `hueco` for the origin (the test Partner has no plan); past the edge: `sólo entorno real (Cloudflare)`.
  - Step 6, billing unchanged and action 24 no longer blocked by the Partner: `hueco`. Action 24 for a plain account: `e2e: admin/adm-08-account-close-on-request.spec.ts:an account with nothing left: says whose it is, needs a reason, and closes it (nocturno)`.

### S15 — Plan change by route (HOS-1579)

- **Preconditions:** A monthly `ACTIVE` principal subscription with a card on staging and two plans in its vertical.
- **Steps:**
  1. Upgrade through `POST /api/v1/protected/billing-subscription/{subscriptionId}/plan-change`. Check the sandbox checkout amount and the credited future first charge. Abandon checkout; the old subscription remains `ACTIVE` and continues billing.
  2. Repeat and authorize. Confirm the “Your plan change is active” email arrives before Mercado Pago's cancellation email. The old subscription and preapproval are cancelled, the successor is `ACTIVE`, and an old addon now belongs to it.
  3. Downgrade. Read the new preapproval amount immediately; capabilities remain until `next_charge_at`.
  4. EX-33: Confirm checkout preserves the future first charge date. If it resets that date, compensation cannot run and the person pays twice (DEC-SUB-006).
- **Expected:** The route chooses the direction and preserves the predecessor until the successor is authorized.
- **Evidence:** Route responses, fake or sandbox provider reads, subscription and addon rows, email order and cron runs.
- **Covers:** AC:B8b:8, AC:B8b:9, AC:B8b:10, AC:B8b:14, AC:B8b:15, AC:B8b:24.
- **Coverage:**
  - Step 1, the checkout amount and the credited first charge: `hueco`.
  - Step 1, the old subscription stays `ACTIVE` while the successor waits: `e2e: billing/billing-19-plan-change-offer.spec.ts:ACTIVE monthly upgrade reaches fake checkout; old stays ACTIVE and successor waits (PR)`. That it keeps billing after the checkout is abandoned: `hueco`.
  - Step 2, our email before the cancellation, old `CANCELLED` and successor `ACTIVE`: `e2e: billing/billing-21-plan-change-end-to-end.spec.ts:upgrade: checkout activates successor and mail precedes predecessor cancellation (PR)`. Our email before Mercado Pago's cancellation email: `sólo MP real`. The old addon moving to the successor: `hueco`.
  - Step 3, downgrade: `e2e: billing/billing-21-plan-change-end-to-end.spec.ts:downgrade: amount changes at request and the scheduled date applies the lower plan; sin correo propio: no existe plantilla (PR)` asserts the new amount at MP right after the request, as this step says (HOS-2159), and the lower plan only after the scheduled date and the `subscription-scheduled-change` job. Keeping the current capabilities until `next_charge_at`: `hueco`.
  - Step 4, EX-33 (checkout resets the future first charge date, M9): `sólo MP real`.
- **Sign-off:** [ ] Date: ______ Executor: ______ Result: ______ Notes: ______

### S16 — Pause, resume and act notices (HOS-1580)

- **Preconditions:** A monthly `ACTIVE` card principal on staging; a test customer and a `SUPER_ADMIN`.
- **Steps:**
  1. Pause for one month from Mi Suscripción. Check the confirmation explains the listing and recurring addons, names this customer's end date, and the sandbox preapproval reads `paused`; the listing leaves the public site.
  2. Resume early. Check the result says only the next charge day and amount, and the sandbox preapproval reads `authorized` with that date.
  3. Pause again and cancel while `PAUSED`. Check the preview says service ends today and the sandbox preapproval reads `cancelled`.
  4. As `SUPER_ADMIN`, pause and resume a customer in the panel. Check the mutation audit records `administrativeAction: ACC_9` and the admin actor.
  5. Change a customer's plan to an upgrade in the panel. Check it returns the checkout, then authorize with the customer's test card.
- **Expected:** The owner and admin surfaces state the effects and dates before each act; S22 ends the paused service today unless unconsumed credit sets its later end.
- **Evidence:** Preview and action responses, sandbox provider reads, listing visibility, subscription rows, and audit entries.
- **Covers:** AC:B8b:22, AC:B8b:25 (TEST:B8b:22, TEST:B8b:25).
- **Coverage:**
  - Step 1, the confirmation names the listing, the addons and this customer's end date, and the pause is sent to the provider: `e2e: billing/billing-20-act-notices.spec.ts:pauses a paid subscription after explaining the listing and addons with this customer date (PR)` and `e2e: billing/billing-22-pause-end-to-end.spec.ts:one monthly subscriber pauses twice, resumes at expiry and early through real routes (PR)`. The sandbox preapproval reads `paused`: `sólo MP real`. The listing leaves the public site: `hueco`.
  - Step 2, early resume shows only the charge day and amount: `e2e: billing/billing-22-pause-end-to-end.spec.ts:one monthly subscriber pauses twice, resumes at expiry and early through real routes (PR)`. The sandbox preapproval reads `authorized` with that date: `sólo MP real`.
  - Step 3, cancelling while `PAUSED`: `hueco`.
  - Step 4, a SUPER_ADMIN pauses and resumes in the panel with the `ACC_9` audit: `hueco` (`admin/adm-24-subscription-finder.spec.ts` only opens the pause screen).
  - Step 5, an upgrade from the panel returns the checkout: `hueco`; authorizing with the test card: `sólo MP real`.

### S17 — Temporary courtesy and revocation (HOS-1590)

- **Preconditions:** A monthly `ACTIVE` card principal in staging with a sandbox preapproval; a test customer and a `SUPER_ADMIN`.
- **Steps:**
  1. Grant one month of temporary courtesy through the service or console until HOS-1592 supplies its route. Read the sandbox preapproval as `paused`, check whether Mercado Pago sent its pause email, and confirm the row is `PAUSED · COURTESY`.
     From HOS-1592, perform this grant in `/clientes/suscripciones/<id>/courtesy`:
     confirm the end date in the panel and an `ACC_1` / `GRANT_COURTESY` audit entry with the grant id.
     Grant another two months and confirm the panel says they are added, the new end date is stored, and MP receives no second pause request.
     On an annual subscription, confirm the panel says unavailable and offers permanent courtesy and a renewal promo.
  2. In the same screen, preview revocation: it names the remaining courtesy lost, no refund, `ACTIVE`, and the predicted charge day. Confirm the action and compare the result's confirmed charge day with the sandbox preapproval's `next_payment_date`.
     Confirm revocation through `POST /api/v1/admin/billing-subscription/{subscriptionId}/courtesy/revoke`. Read the preapproval as `authorized`; check whether Mercado Pago sent its resume email.
  3. Check our `billing.courtesy-revoked` email and compare its next charge date with the sandbox preapproval's `next_payment_date`.
- **Expected:** The subscription returns to `ACTIVE`, the pause has `actual_end_at` written immediately, the next charge dates agree, and the two provider email outcomes are recorded.
- **Evidence:** Route response, read-only subscription, pause, grant and outbox rows; sandbox preapproval reads; both provider email observations and our notice.
- **Covers:** AC:B9b:11, AC:B9b:13, AC:B9b:14; TEST:B9b:11, TEST:B9b:13, TEST:B9b:14, TEST:B9b:15.
- **Coverage:**
  - Step 1, the grant pauses the preapproval and the row reads `PAUSED · COURTESY`: `hueco`.
  - Step 1, the panel end date and adding months: `e2e: admin/adm-21-temporary-courtesy-confirmations.spec.ts:an existing monthly courtesy adds two calendar months and confirms the new end (PR)`. The `ACC_1` / `GRANT_COURTESY` audit and no second pause request: `hueco`.
  - Step 1, annual unavailable with both alternatives: `e2e: admin/adm-21-temporary-courtesy-confirmations.spec.ts:annual plan explains unavailability and both alternatives (PR)`.
  - Step 1, Mercado Pago's pause email: `sólo MP real`.
  - Step 2, the revocation preview and the confirmed charge day: `e2e: admin/adm-21-temporary-courtesy-confirmations.spec.ts:revocation explains the loss, refund, ACTIVE and charge day (PR)`. The date compared with the provider, the preapproval reading `authorized` and `actual_end_at` written: `hueco`. Mercado Pago's resume email: `sólo MP real`.
  - Step 3, our `billing.courtesy-revoked` email and its date: `hueco`.

### S18 — Addon purchase: recurring checkout and one-time order (HOS-1593)

- **Preconditions:** A paying `ACTIVE` principal in staging, a test card, and saleable recurring and one-time addon products.
- **Steps:** Buy a recurring addon through the protected API; authorize its own sandbox checkout. Repeat the POST with the same `orderRequestId`. Buy a one-time addon with the test card. Let a second recurring checkout expire without authorization.
- **Expected:** The addon has its own preapproval and its `external_reference` names the complement row; the principal amount stays unchanged. Replay creates no second preapproval. The one-time order has a payment on its `ACTIVE` instance and an end date. A3 sends our email before cancelling the expired preapproval.
- **Evidence:** API responses, read-only sandbox preapprovals and order, addon instance and payment rows, receipt, and outbox delivery time.
- **Covers:** AC:B10:1, AC:B10:2, AC:B10:3, AC:B10:4; TEST:B10:1, TEST:B10:2, TEST:B10:3, TEST:B10:4, TEST:B10:5.
- **Coverage:**
  - Recurring addon on its own preapproval with the principal amount unchanged: `e2e: billing/billing-24-addon-end-to-end.spec.ts:recurring addon bought from the screen is authorized on its own preapproval (PR)`.
  - `external_reference` names the complement row: `hueco`.
  - Replaying the same `orderRequestId` creates no second preapproval (M3): `hueco`.
  - One-time addon order: `hueco`, deferred with the one-time flow to HOS-2179 (no e2e catalog has a one-time product).
  - A3, our email before the expired checkout is cancelled: `e2e: billing/billing-24-addon-end-to-end.spec.ts:abandoned recurring checkout: our mail first, then exactly one cancellation (PR)`.

### S19 — Addon end of life: expiry, purged listing and declined order (HOS-1594)

- **Preconditions:** A paying principal in staging, owned listings, saleable recurring and fixed-days one-time addons, and Mercado Pago sandbox test cards.
- **Steps:**
  1. Buy and activate a recurring `LISTING` addon, then purge its listing with `POST /protected/{plural}/{id}/purge` (PB12). HOS-2669 (D12): the addon is NOT cancelled. Check that its complement is `CANCEL_SCHEDULED` with `service_ends_at` on the end of the paid period, the instance is still `ACTIVE` and the addon preapproval is still `authorized`; check that the principal preapproval is unchanged. Then, for an ARCHIVED listing (owner, support or inactivity), check the same schedule within 15 minutes (`subscription-service-end` cron); reactivate the listing before the date and check the complement returns to `ACTIVE`; archive again and, with the staging clock past the date, run the cron and check the instance and complement are `CANCELLED` and the preapproval is `cancelled` only then.
  2. Buy a one-time addon with a rejection test card. Read the purchase immediately and inspect the failed `/v1/orders` order.
  3. Retry the purchase with another card and a new request identifier. Compare instance and order identifiers.
  4. Buy a fixed-days one-time addon, unpublish its listing, and pass `ends_at` using the staging clock if available. Read its instance and coverage.
- **Expected:** Purging or archiving schedules the addon's end on the paid period without touching the provider; reactivating before the date undoes it; the date arriving with the listing still out cancels the addon, its complement and the preapproval once; the rejected order yields `ABANDONED` immediately; the new request creates a new instance and order; fixed-days expiry reaches `EXPIRED` while unpublished.
- **Evidence:** Read-only addon, complement, principal, order and outbox rows; sandbox preapproval and order reads; delivery and cancellation timestamps.
- **Covers:** AC:B10:5, AC:B10:6, AC:B10:7; TEST:B10:6, TEST:B10:7, TEST:B10:8.
- **Coverage:**
  - Step 1, the purge schedules the addon's end and does not cancel the preapproval: `e2e: billing/billing-24-addon-end-to-end.spec.ts:deleting the listing names the addon and its price, then schedules its end on the paid period (PR)`. The principal unchanged after the purge: `hueco`.
  - Steps 2–4, the one-time order rejected, retried and expired: `hueco`, deferred to HOS-2179.

### S20 — Addon version publication, free addon under grant and purchase screen (HOS-1595)

- **Preconditions:** Staging has a `SUPER_ADMIN`, an admin without `billing.publishAddonVersion`, a paying owner with a listing boost, and a separate test beneficiary of a live `includesAddons: true` grant. The sandbox has an approved recurring addon amount and a test card.
- **Steps:**
  1. Through the admin API, preview and publish a new version of a recurring addon with no live purchases and a new price. Open a new recurring checkout from `/es/mi-cuenta/complementos/`; compare its price with the previously bought instance's `addon_version_id`. Ask the admin without permission to publish.
  2. From the purchase screen, choose a compatible addon under the grant; inspect the `ACTIVE` instance and its `title_anchor_id`, then revoke the grant.
  3. Open a paid `LISTING` boost summary for a draft listing and a published listing. Read the notice before confirming either.
  4. Buy the recurring addon from the screen and follow checkout back to `/es/mi-cuenta/complementos/?compra=…`; observe processing until `ACTIVE`.
  5. (HOS-4522) On an account with a paid recurring addon and no plan other than a live grant signed with `includesAddons: false`, open the revocation in the admin and read the preview, then revoke. Creating the grant while the paid plan is still live keeps the addon; cancelling the plan first ends it.
- **Expected:** The new checkout uses the new price while the old instance keeps its version; the unpermitted admin gets 403. The grant choice is `ACTIVE` without a sandbox preapproval or order and becomes `CANCELLED` without a provider call when revoked. The draft summary warns that the boost is charged while hidden, and the published summary has no warning. The recurring checkout returns to the localized purchase screen and reaches `ACTIVE`. One-time offers do not appear on the web purchase screen. In step 5 the preview names the paid addon, and the revocation leaves its instance and complement `CANCELLED`, its sandbox preapproval cancelled, one `billing.addon-cancelled` email, and a `COMPLEMENTO_CON_PERIODO_COBRADO_POR_REVOCACION` mark when the charged period is still open. Nothing is refunded.
- **Evidence:** Admin API responses, read-only addon product and instance rows, grant anchor, sandbox preapprovals and orders, purchase screen captures, checkout return URL and purchase status reads.
- **Covers:** AC:B10:8, AC:B10:11, AC:B10:12, AC:B10:13; TEST:B10:9, TEST:B10:13, TEST:B10:14, TEST:B10:15.
- **Nota:** pago único: ver HOS-2179.
- **Coverage:**
  - Step 1, the old instance keeps its version: `e2e: admin/adm-22-addon-version-editor.spec.ts:Publicar una versión muestra qué cambia contra la vigente y deja las compras previas en su versión (PR)`. A new version with a new price used by the next checkout: `hueco` (that test changes only a limit).
  - Step 1, the admin without permission: `e2e: admin/adm-22-addon-version-editor.spec.ts:un admin sin SUPER_ADMIN no tiene el editor (PR)` checks the missing link and a 403 on the catalog `GET`. The 403 on the publish route: `hueco`.
  - Step 2, the free addon under an `includesAddons` grant, without a provider, cancelled on revoke: `hueco`.
  - Step 3, the draft and published summaries: `e2e: billing/billing-23-addon-hidden-listing-notice.spec.ts:${status} RECURRING: summary and correct pre-confirmation notice (PR)`.
  - Step 4, the redirect from the real checkout: `sólo MP real`. The screen at `?compra=…` waits until `ACTIVE`, and one-time offers are absent: `hueco`.
  - Step 5, the paid addon previewed and cancelled on revoke: `hueco` in e2e; the integration test `permanent-grant-revoke-orphans.test.ts` covers it against the fake provider.

### S21 — B10 addon exit and end-to-end rehearsal (HOS-1596)

- **Preconditions:** Staging has the Phase 3 epic deployed, Mercado Pago sandbox, a paying owner with a published listing, and an approved recurring addon amount.
- **Steps:** Buy a recurring listing boost from `/es/mi-cuenta/complementos/` and authorize its own sandbox checkout; verify the instance is `ACTIVE`. Open listing deletion and read which addon is lost and its price before confirming. Purge the listing; observe our email before the addon preapproval is cancelled. Under Q1 option 3, the one-time order and its refund are deferred to HOS-2179 and are outside the web flow.
- Refund at the provider: moved to P2 / P12 (HOS-2302); staging answers 401.
- **Expected:** The addon has its own preapproval; the principal amount stays unchanged. The purge closes the instance and complement once, after our email, and the exit suites cover all LISTA:B10 clauses on real A1 rows where required.
- **Evidence:** Purchase screen and purge preview captures; read-only addon, complement, principal and outbox rows; sandbox preapproval and cancellation records; B10 integration and E2E P0 CI results.
- **Covers:** AC:B10:9, AC:B10:10, AC:B10:14; TEST:B10:10, TEST:B10:11, TEST:B10:12, TEST:B10:16.
- **Coverage:**
  - The purchase from the screen, its own preapproval, the deletion preview with the addon and its price, and our email before the cancellation: `e2e: billing/billing-24-addon-end-to-end.spec.ts:recurring addon bought from the screen is authorized on its own preapproval (PR)` and `e2e: billing/billing-24-addon-end-to-end.spec.ts:deleting the listing names the addon and its price, then schedules its end on the paid period (PR)`.
  - Authorizing the real sandbox checkout: `sólo MP real`.

### S22 — B13b moderation, unpublication, withdrawal and action 20 (HOS-1625)

- **Preconditions:** Staging has the Phase 3 epic deployed, Mercado Pago sandbox, a paying owner with a published listing and a live recurring listing boost, a `SUPER_ADMIN`, and an `ADMIN` without `billing.publishAddonVersion`.
- **Steps:**
  1. As the owner, start unpublishing the listing. Confirm the dialog names the boost, says its charge continues while unpublished, and links to withdrawal. Unpublish and publish the listing again.
  2. As an admin with moderation access, take down the listing. Confirm the moderation dialog names the boost. Read the moderation email and the owner's My Account notice; each names the boost and offers the withdrawal link.
  3. Follow the link to `/es/mi-cuenta/complementos/`, withdraw the recurring boost, and observe our cancellation email before the sandbox provider cancellation email. Read the addon's preapproval by ID and confirm the principal amount is unchanged.
  4. As `SUPER_ADMIN`, create an addon and publish a new version in the action 20 editor. Check the confirmation diff and its statement that earlier purchases remain anchored to their version. Retire and restore the test product; verify it leaves and returns to sale while existing purchases stay anchored.
  5. As the `ADMIN` without the action 20 permission, confirm the editor link is absent and the admin route and API reject access.
- **Expected:** The unpublish and moderation surfaces name the live recurring boost and offer its withdrawal. Withdrawal closes its own instance after our email and before the provider cancellation, without changing the principal. Action 20 shows the version diff, preserves earlier purchases, retires and restores saleability, and rejects the unpermitted admin. Total retirement of live purchases is outside this smoke and belongs to HOS-2097.
- **Evidence:** Dialog, email, My Account, withdrawal and editor captures; read-only instance, complement, product, version, principal and outbox rows; sandbox preapproval and cancellation records; E2E P0 CI result.
- **Covers:** AC:B13b:1, AC:B13b:2, AC:B13b:3, AC:B13b:4; TEST:B13b:1, TEST:B13b:2, TEST:B13b:3.
- **Coverage:**
  - Step 1, the unpublish dialog names the boost, the continuing charge and the withdrawal link: `e2e: billing/billing-26-unpublish-recurring-addon.spec.ts:the confirmation names the recurring feature and its continuing charge and offers withdrawal (PR)`. Unpublishing and publishing again: `hueco`.
  - Step 2, the moderation dialog, email and My Account notice name the boost: `e2e: billing/billing-25-moderation-recurring-addon.spec.ts:the moderation notice names the charged recurring feature, offers withdrawal, and withdrawal cancels it (PR)`.
  - Step 3, withdrawal sends our email before the provider cancellation: the same `billing-25` test (PR); it checks that the principal is not cancelled, not its amount. Mercado Pago's cancellation email: `sólo MP real`.
  - Step 4, create, version diff, anchored purchases and retire: `e2e: admin/adm-22-addon-version-editor.spec.ts:Publicar una versión muestra qué cambia contra la vigente y deja las compras previas en su versión (PR)`. Restoring the product to sale: `hueco`.
  - Step 5, the editor link absent and the API rejecting: `e2e: admin/adm-22-addon-version-editor.spec.ts:un admin sin SUPER_ADMIN no tiene el editor (PR)`; the admin route itself is not opened.

### S23 — B12 plan migration and price increase (HOS-1616)

- **Preconditions:** Staging has the Phase 3 epic deployed, Mercado Pago sandbox, a `SUPER_ADMIN`, and two plans of one vertical with sandbox card customers: plan A to retire with a monthly and an annual customer, and plan B with a monthly customer whose new version (higher price) is published by action 18.
- **Steps:**
  1. Retire plan A by action 18. Confirm nobody moved: amounts, next charge dates and entitlements of both customers are unchanged.
  2. In action 17, launch the retirement migration A → the current sellable target. Check the preview shows each customer with the version label, current and new price, and their own date. Read the announcement email of each customer.
  3. Launch the price increase on plan B (reason «increase»). Check the preview uses the 60-day notice and keeps a live promo on the new price.
  4. With the adjustable clock or by waiting, reach seven days before the monthly customer's date: observe our third email BEFORE the Mercado Pago amount-change email, then read the preapproval by ID and confirm `transaction_amount` is the new amount (minus the promo for the increase).
  5. Open the retired versions list: plan A's version shows its live customers; it disappears when its last customer leaves.
  6. Cancel a second migration with a pending customer and read the «nothing changes» email.
- **Expected:** Retiring moves nobody. Each email carries the customer's own date. The amount mutates seven days before that date, after our email, on the same preapproval, and is verified by reading it back. The annual customer is untouched. Cancelling leaves applied rows alone and notifies each pending customer.
- **Evidence:** Preview and retired-versions captures; the four emails (ours before the provider's); read-only preapproval, scope row and outbox records; CI results of TEST:B12:8, TEST:B12:9, TEST:B12:10 and the E2E P0 TEST:B12:12.
- **Covers:** AC:B12:8, AC:B12:9, AC:B12:10, AC:B12:11; TEST:B12:8, TEST:B12:10, TEST:B12:11, TEST:B12:12.
- **Coverage:**
  - Step 1, retiring by action 18 moves nobody: `hueco` (no assertion on amounts, dates or entitlements right after retiring).
  - Step 2, the preview per customer: `e2e: admin/adm-23-plan-migration-preview.spec.ts:Dado un plan retirado con clientes, SUPER_ADMIN ve a cada cliente con subida o bajada, precios y fecha; su cuenta queda excluida; destino no vendible se rechaza y el lanzamiento guarda plazos (PR)` (the version label is not checked). The announcement email per customer: `e2e: billing/billing-27-plan-migration-end-to-end.spec.ts:the first contact notice states the date and both prices (PR)`.
  - Step 3, the price increase with the 60-day notice and the live promo: `hueco`.
  - Step 4, our third email before the amount mutation and `transaction_amount` read back: `e2e: billing/billing-27-plan-migration-end-to-end.spec.ts:S37 mutates the card amount only after our mails, waits for paused and grace, and applies the manual payer without the provider (PR)`, for a retirement, not an increase. Mercado Pago's amount-change email: `sólo MP real`.
  - Step 5, the retired versions list: `hueco`.
  - Step 6, cancelling a migration and the «nothing changes» email: `hueco`.
  - The annual customer untouched: `hueco`.

### S24 — Listing photo cap and the venue photo pack (HOS-2495)

- **Preconditions:** Staging has HOS-2495 deployed. On the VPS, `hops --target=staging db-seed-migrate --status` lists `0196-hos-2495-listing-photo-limits-grant` as applied (the VPS `hops` is a compiled binary: run `hops update` first, or the status reads an old checkout). Mercado Pago sandbox. A venue owner on `venue-basico` (cap 15) with a published venue holding a cover and 16 approved gallery photos, and an experience owner with a published experience.
- **Steps:**
  1. Right after the deploy, open the public page of a published venue and of a published experience whose owners have coverage. Both galleries still show their photos (not the cover alone).
  2. As the venue owner, open `/es/mi-cuenta/comercio/venue/{id}/editar/fotos/`. The cap line reads «Subí hasta 15 fotos de tu ficha de Comer y salir.» with «15 de tu plan = 15»; photo 16 carries «No se muestra: superás tu tope» and the summary counts 1; the public page shows 15 gallery photos.
  3. Move photo 16 up one place. Reload the editor: the badge is now on the photo that moved down. Reload the public page: it shows the new order and still 15 photos.
  4. Buy «Extra Venue Photos Pack (+20 photos)» in the Mercado Pago sandbox. After the webhook, reload the editor: the cap reads 35 with «15 de tu plan + 20 de packs de fotos = 35», no tile is marked, and the public page shows all 16.
  5. Cancel the pack (or let it end). Reload: the cap is back to 15, photo 16 is marked again, and the public page shows 15 after the cache revalidates.
  6. As the experience owner, open the experience `fotos` page: the same editor, the experience copy and cap; upload one photo, edit its alt text, delete it with the confirmation.
  7. With an owner who has no plan and no trial, open `fotos`: «necesitás un plan» with a «Ver planes» link, uploads disabled, existing photos listed. No screen at any step shows «Limit reached» or «Entitlement required».
- **Expected:** The cap in the editor, the number step 7 enforces and the public gallery agree at every step. Buying and losing the pack moves the cap and the hidden photos with it. No raw API message reaches the screen.
- **Evidence:** Captures of the editor cap line and breakdown at 15 and 35, of the over-cap badge before and after the reorder, and of the public gallery count at each step; the sandbox preapproval ID of the pack.
- **Covers:** HOS-2495 AC-1, AC-5, AC-6, AC-10, AC-11, AC-14, AC-15, AC-20; risk R-1.
- **Coverage:**
  - Step 1, galleries intact after the deploy (R-1): `hueco` (needs the real migration order on the VPS).
  - Steps 2 and 3, cap line, badge and reorder: `e2e: verticals/listing-photos-cap.spec.ts (PR)` with seeded rows on the trial cap; `unit: apps/web/test/components/host/editor/PhotoSection.verticals.test.tsx`.
  - Steps 4 and 5, buying and losing the pack: `sólo MP real` for the purchase; the cap arithmetic is covered by the API allowance tests.
  - Step 6, the experience editor: `unit: PhotoSection.verticals.test.tsx` (experience cases).
  - Step 7, no plan: `unit: PhotoSection.plan-cap.test.tsx` (AC-6), `PhotoSectionDescription.test.tsx`.

### Sign-off

| Date | Executor | PR | Result | Notes |
| --- | --- | --- | --- | --- |
| | | | | |

### S25 — A plan change whose card Mercado Pago rejects (HOS-4525)

- **Preconditions:** An `ACTIVE` card subscription on `staging` (MP sandbox) and a rejected test card
  (holder `OTHE`).
- **Steps:**
  1. Start a plan change and pay with the rejected card, then go back to «Mi suscripción».
  2. Press «Terminar el pago en Mercado Pago».
  3. Repeat step 1 with a new plan change and, without pressing anything, wait for the next
     `billing-creations-sweep` run (minute 1 + 5n).
  4. Start the plan change once more and pay with an approved card.
- **Expected:** In steps 2 and 3 the pending row becomes `CHARGE_DECLINED`, the current subscription
  stays `ACTIVE`, and its card says the change could not be completed and offers «Cambiar de plan».
  Step 2 never opens the Mercado Pago page. Exactly one `billing.attempt-not-completed` mail exists
  per rejected attempt, and no `payment` row. Step 4 completes the change.
- **Evidence:** Read-only `GET /preapproval/{id}` (`cancelled`); the `subscription`, `payment` and
  `email_outbox` rows; the job's `cron_runs` row (`details.providerCancelled.closed`); screenshots.
- **Covers:** HOS-4525 (`TRANS:B:S41`).
- **Coverage:**
  - Mercado Pago cancelling the preapproval after rejecting the card validation: `sólo MP real`.

### S26 — A rejected first payment keeps the referee discount for another vertical (HOS-4534)

- **Preconditions:** On `staging` (MP sandbox), the referral program enabled with a referee code
  valid for every vertical; a new account signed up through a referral link, with no subscription
  and a draft listing in two verticals; a rejected test card (holder `OTHE`).
- **Steps:**
  1. Subscribe to a monthly plan of the first vertical and pay with the rejected card.
  2. Wait until the subscription is `CHARGE_DECLINED` and its `provider_link.cancelled_seen_at` is
     set.
  3. Subscribe to a monthly plan of the second vertical and stop at the Mercado Pago page.
- **Expected:** The Mercado Pago page of step 3 shows the discounted amount. The single
  `promo_redemption` row of the account now points at the second subscription.
- **Evidence:** The `subscription`, `provider_link` and `promo_redemption` rows after steps 2 and 3;
  a screenshot of the Mercado Pago page.
- **Covers:** HOS-4534.
- **Coverage:**
  - The carry and its two refusals (not seen cancelled, covered period): integration
    `checkout-promos-review.test.ts`, block M2.

### S27 — An addon kept by an open plan checkout ends with it (HOS-4523)

- **Preconditions:** On `staging` (MP sandbox), an account with a paid recurring addon and no plan
  other than a live grant signed with `includesAddons: false`, as in the HOS-4522 step above. The
  addon must have `LISTING` or `USER` scope: one tied to the subscription is cancelled at step 2.
- **Steps:**
  1. Subscribe to a plan of a vertical the addon covers and stop at the Mercado Pago page.
  2. Revoke the grant in the admin.
  3. Cancel the pending subscription from «Mi suscripción».
  4. Wait for the next `subscription-window-expiry` run (every 15 minutes).
- **Expected:** After step 2 the addon is still `ACTIVE`. After step 4 the addon and its
  subscription are `CANCELLED`, its preapproval is cancelled in Mercado Pago, the account received
  one addon-cancelled mail and there is no refund.
- **Evidence:** The `addon_instance`, `subscription` and `refund` rows after steps 2 and 4; the
  preapproval read at the provider.
- **Covers:** HOS-4523.
- **Coverage:**
  - The preapproval of the addon ending at Mercado Pago: `sólo MP real`.

### S28 — A paid addon activates without its authorization notice (HOS-4526)

- **Preconditions:** On `staging` (MP sandbox), an account with a paid plan and no recurring addon.
- **Steps:**
  1. Buy a recurring addon with an approved card and wait for the first charge to be credited.
  2. Check in `provider_notification` whether the `subscription_preapproval` notice arrived before
     the next `subscription-window-expiry` run (every 15 minutes).
  3. Read `details.creditedAddons` of that job's `cron_runs` row.
- **Expected:** The addon and its subscription are `ACTIVE` once, however they were activated, and
  `creditedAddons.failed` is 0. If the notice was late or missing, `creditedAddons.activated`
  counts the addon.
- **Evidence:** The `addon_instance`, `subscription`, `payment` and `provider_notification` rows;
  the `cron_runs` row.
- **Covers:** HOS-4526.
- **Coverage:**
  - The recovery with the notice missing: integration `addon-credited-pending-recovery.test.ts`. On
    staging the notice normally arrives, so the step may only show that nothing breaks.

### S29 — A plan version is published with its prices (HOS-4516)

- **Preconditions:** On `staging`, a super admin, a plan on sale with a monthly and an annual price,
  and an account subscribed to it.
- **Steps:**
  1. In the admin plan catalog, open the publish form of that plan and read the price of each cycle.
  2. Change only the monthly price, ask for the review and publish.
  3. Open the public plans page in `es`, `en` and `pt` right after publishing, and start a purchase of
     that plan, without paying. Open those pages once before step 2, so they are already cached.
  4. In the form, check a cycle without a price and ask for the review.
  5. Publish the plan again with its original monthly price.
- **Expected:** The form starts from the current prices. The review shows the previous and the new
  price. The plan never leaves the public page, and the page and the checkout show the new monthly
  price and the same annual one. Step 4 is rejected before the review. The existing subscription keeps
  its plan version and its amount.
- **Evidence:** The `billing_option` rows of both versions; the `billing_option.price_set` event; the
  `subscription` row before and after; the public page.
- **Covers:** HOS-4516, HOS-4566.
- **Coverage:**
  - The rules and the saved rows: integration `plan-publication.prices.test.ts`.
  - That each catalog write purges the pages: `pricing-cache-purge.test.ts`.
  - The public page and the checkout after a real publication: this step.

## Part 2 — Production (cutover step 5c)

Executed in step 5c of the cutover, after step 5. **Owner only.**
This part is TEST:B13a:15 and TEST:U1:20.

### P1 — Real checkout

- **Preconditions:** The owner's account on production; a card on file with an approved amount.
- **Steps:**
  1. Open the application page on the production site as the owner.
  2. Complete a real checkout with the owner's card.
- **Expected:** The subscription row reaches `ACTIVE`; the delivery lands in `provider_notification`
  with its channel.
- **Evidence:** Read-only query on `subscriptions` and `provider_notification` from the admin
  database.
- **Covers:** TEST:B3:36 (real checkout); AC:B3:34 (checkout confirmed).
- **Coverage:**
  - The owner's real card and checkout: `sólo MP real`. The simulated counterpart of `ACTIVE` is S1 step 3. `provider_notification`: `hueco` (see S1).

### P2 — Refund (revocation, confirmed refund and addon refund)

- **Preconditions:** P1 completed successfully; an active subscription exists.
- **Steps:**
  1. Open the subscription in the admin panel.
  2. Trigger the revocation (S36, total refund + cancellation in one act, DEC-RF-001).
  3. Re-read the subscription and the payment.
  4. Confirm the refund (action 13 of B6) on the payment from P1 and read the `refund` move from
     `REQUESTED` to its final state.
  5. If a recurring addon was purchased (P9/P12), refund the addon charge and read that the refund
     of the addon payment reaches its final state. The one-time order and its refund stay deferred
     to HOS-2179.
- **Expected:** The subscription is cancelled; the payment shows a full refund.
- **Evidence:** Read-only query on `subscriptions`, `payments`, and `payment_refunds`.
- **Covers:** H-11 (return via admin panel revocation).
- **Nota:** Why here: staging cannot do this (401 "Unauthorized use of live credentials",
  HOS-2302).
- **Coverage:**
  - Steps 1–2, the revocation cancels and creates a full refund request: `e2e: billing/billing-10-admin-revocation.spec.ts:ACTIVE revocation shows the full refund and sends our notice before provider cancellation (PR)`.
  - Steps 4–5, the refunds executed at the provider (confirmed refund and addon refund): `sólo MP real, HOS-2302` (e2e stops at `REQUESTED`, or settles it as an external refund). The refund from the admin end to end: `en curso: HOS-2153`.

### P3 — Mercado Pago email

- **Preconditions:** A real payment was processed (P1 or P2).
- **Steps:** Check the owner's inbox for the email sent by Mercado Pago.
- **Expected:** The email arrived at the owner's address; its content matches the MP template
  (do not quote email text as a contract — it has not been measured).
- **Evidence:** Screenshot of the email in the inbox (subject, date, presence).
- **Covers:** Mercado Pago transactional emails to the customer.
- **Coverage:**
  - All steps: `sólo MP real`.

### P4 — Edge cache on production

- **Preconditions:** A public listing on production.
- **Steps:**
  1. Read the listing and note the `CF-Cache-Status` header.
  2. Change the listing coverage.
  3. Re-read the listing and verify revalidation.
- **Expected:** Same behavior as on staging: cache HIT, then REVALIDATED or MISS after a change.
- **Evidence:** `curl -I https://<production-domain>/<listing-slug>/` before and after the change.
- **Covers:** Cloudflare edge cache in production.
- **Coverage:**
  - All steps: `sólo entorno real (Cloudflare)`.

### P5 — Cron schedules on the first day

- **Preconditions:** The billing crons are running on production (after step 5 of the cutover).
- **Steps:**
  1. Compare the running crons against the manifest at
     `apps/api/src/cron/schedules.manifest.ts`.
  2. Check the Sentry cron monitors for `billing-reconciliation-sweep` (included in the cron
     schedules) and `listing-coverage-reconciler`, and verify the
     `subscription-renewal-notice` cron appears in the manifest.
- **Expected:** Each cron matches the manifest schedule; the Sentry monitors exist with the
  correct interval.
- **Evidence:** Screenshot of the Sentry Crons page for production; the manifest file.
  Sentry monitors: see [Billing cron monitors](./cron-monitors.md#sentry-crons).
- **Covers:** Cron schedules on production, the first day (includes
  `billing-reconciliation-sweep` and `subscription-renewal-notice`).
- **Coverage:**
  - All steps: `sólo entorno real (Sentry, cron scheduler)`.

### P6 — Real plan change

- **Preconditions:** The owner's production account has an `ACTIVE` card subscription and an approved upgrade amount.
- **Steps:**
  1. Confirm `subscription-succession-reevaluation` is present in the cron panel and runs without rows.
  2. Repeat S15 step 2 with the owner's card and approved amount; inspect both subscriptions and the provider's cancellation read.
- **Expected:** The successor activates before the predecessor closes.
- **Evidence:** Route response, provider read, subscription rows and cron panel.
- **Covers:** AC:B8b:8, AC:B8b:24.
- **Coverage:**
  - Step 1, the job in the cron panel: `sólo entorno real (cron scheduler)`.
  - Step 2 with the owner's card: `sólo MP real`. The order successor-before-predecessor is simulated in S15 step 2.

### P7 — Real pause and resume (HOS-1580, HOS-1581)

- **Preconditions:** The owner's production account has an `ACTIVE` monthly card subscription that allows a pause.
- **Steps:**
  1. Pause for one month from Mi Suscripción with the owner's card; read the real preapproval as `paused`.
  2. Resume early; compare the date shown on screen with the real preapproval, which reads `authorized` with that next charge date.
- **Expected:** The preapproval moves from `paused` to `authorized`, and its next charge date matches the screen.
- **Evidence:** Owner screen, subscription and pause rows, and read-only provider preapproval reads.
- **Covers:** AC:B8b:22, AC:B8b:23, AC:B8b:26; TEST:B8b:25, TEST:B8b:26.
- **Coverage:**
  - All steps: `sólo MP real`. The simulated counterpart is S16 steps 1–2.

### P8 — Temporary courtesy and revocation (HOS-1590)

- **Preconditions:** The owner's internal production account has an `ACTIVE` monthly card subscription and an approved amount.
- **Steps:** Grant one month of temporary courtesy through the service or console until HOS-1592 supplies its route; read the Mercado Pago preapproval as `paused` and check its provider email. Confirm revocation through the admin route; read the preapproval as `authorized`, compare its `next_payment_date` with the date in our `billing.courtesy-revoked` email, and check the provider resume email.
  From HOS-1592, perform the grant and revocation in `/clientes/suscripciones/<id>/courtesy` with the internal monthly account: verify the grant end date and audit entry, the loss/no-refund/`ACTIVE`/predicted-date confirmation, the confirmed result date, and both provider emails.
- **Expected:** The subscription moves `PAUSED · COURTESY` → `ACTIVE`; the next charge dates agree, and both provider emails are observed.
- **Evidence:** Read-only subscription, pause, grant and outbox rows; read-only provider preapproval reads; both provider emails and our notice.
- **Covers:** AC:B9b:11, AC:B9b:13, AC:B9b:14; TEST:B9b:11, TEST:B9b:13, TEST:B9b:14, TEST:B9b:15.
- **Coverage:**
  - All steps: `sólo MP real`. The simulated parts and the gaps are in S17.

### P9 — Real addon purchase (HOS-1593)

- **Preconditions:** The owner's internal production account has a paying `ACTIVE` principal and an approved addon amount.
- **Steps:** Buy a recurring addon and a one-time addon through the protected API with the owner's card. Read both provider charges and observe the provider email and card summary.
- **Expected:** The plan and addon have separate charges and preapprovals; the one-time order has its own payment on an `ACTIVE` instance.
- **Evidence:** Owner account responses, read-only provider records, card summary, provider email, and read-only addon/payment rows.
- **Covers:** AC:B10:1, AC:B10:2, AC:B10:3, AC:B10:4; TEST:B10:1, TEST:B10:2, TEST:B10:3, TEST:B10:4, TEST:B10:5.
- **Coverage:**
  - All steps: `sólo MP real`. The recurring half is simulated in S18; the one-time half is deferred to HOS-2179.

### P10 — Real purged-listing addon cancellation (HOS-1594)

- **Preconditions:** The owner's internal production account has an active principal and an approved recurring `LISTING` addon amount.
- **Steps:** Repeat S19 step 1 with the owner's card and approved amount (HOS-2669, D12: the end is scheduled on the paid period and the preapproval is cancelled when it arrives). After the date observe our notice and the provider's cancellation email; verify that no charge occurs on or after the period end.
- **Expected:** Until the period end the addon is `ACTIVE` and its preapproval `authorized`; at the period end the addon and its complement are `CANCELLED`, our notice precedes cancellation, the principal stays active, and the addon has no later charge. One extra charge on the period-end day is the risk to watch: the job cancels within 15 minutes of that date.
- **Evidence:** Read-only instance, complement, principal, outbox and provider records; both emails and subsequent provider charge history.
- **Covers:** AC:B10:6; TEST:B10:7.
- **Coverage:**
  - All steps: `sólo MP real`. The order of our notice and the cancellation is simulated in S19 step 1.

### P11 — Phase 3 real recurring addon purchase (HOS-1595)

- **Preconditions:** The owner's internal production account has an active paying principal and an approved recurring addon amount; only the owner runs this item.
- **Steps:** Buy a recurring addon from `/es/mi-cuenta/complementos/` with the owner's card. Observe the returned purchase and both the principal and addon charges.
- **Expected:** The recurring addon becomes `ACTIVE` with its own preapproval and charge, separate from the principal's unchanged amount; the provider sends its charge email. Action 20 is not executed in production smoke.
- **Evidence:** Owner account screen and purchase response, read-only provider and payment records, card statement, provider email, and read-only addon instance rows.
- **Covers:** AC:B10:1, AC:B10:2, AC:B10:11; TEST:B10:13 and the Phase 3 production go-live smoke.
- **Nota:** pago único: ver HOS-2179.
- **Coverage:**
  - All steps: `sólo MP real`. The simulated counterpart is S21.

### P12 — B10 real recurring addon and exit smoke (HOS-1596)

- **Preconditions:** The owner's internal production account has an active paying principal, a published listing, an approved recurring addon amount and the owner's approved card; only the owner runs this item.
- **Steps:** Buy a recurring listing boost from `/es/mi-cuenta/complementos/` with the owner's card and follow its real checkout. Inspect the addon and principal charges, then read the deletion preview before purging the listing. Observe our email before the provider cancellation. Under Q1 option 3, the real one-time order and its refund are deferred to HOS-2179 and are outside the web flow.
- **Expected:** The addon reaches `ACTIVE` with a separate preapproval and charge, while the principal amount stays unchanged. Purging closes the addon and complement once; our notice arrives before cancellation and no later addon charge occurs.
- **Evidence:** Owner purchase screen and deletion preview; read-only provider, addon, complement, principal, payment and outbox records; card statement and both email observations; E2E P0 CI result.
- **Covers:** AC:B10:9, AC:B10:10, AC:B10:14; TEST:B10:10, TEST:B10:11, TEST:B10:12, TEST:B10:16.
- **Coverage:**
  - All steps: `sólo MP real`. The simulated counterpart is S21.

### P13 — B13b real owner withdrawal (HOS-1625)

- **Preconditions:** The owner's internal production account has a paying principal, a published listing with a live recurring boost, and the owner's approved card; only the owner runs this item.
- **Steps:** From the listing's unpublish confirmation, read the named boost and continuing charge without completing unpublication. Follow its withdrawal link to `/es/mi-cuenta/complementos/` and withdraw that one boost. Observe our cancellation email before the provider's cancellation email; read the addon's preapproval and subsequent charge history.
- **Expected:** The boost and its complement become `CANCELLED`, the principal remains active and its amount unchanged, the provider preapproval is cancelled after our email, and the boost has no next charge. Action 20 is not executed in production smoke. Total retirement of live purchases belongs to HOS-2097.
- **Evidence:** Owner confirmation and withdrawal captures; read-only addon, complement, principal and outbox rows; provider preapproval and charge history; both email observations; E2E P0 CI result.
- **Covers:** AC:B13b:1, AC:B13b:2, AC:B13b:3, AC:B13b:4; TEST:B13b:1, TEST:B13b:2, TEST:B13b:3. The editor and retirement coverage is from staging S22 and CI, not a production action.
- **Coverage:**
  - All steps: `sólo MP real`. The simulated counterpart is S22 steps 1–3.

### P14 — B12 real price increase mutation (HOS-1616)

- **Preconditions:** The owner's internal production account has an active card principal on a plan version whose successor (higher price, approved by the owner) is published; only the owner runs this item.
- **Steps:** Launch the price increase for that one account from action 17. Read the announcement. Seven days before the account's date, observe our third email and then the Mercado Pago amount-change email; read the preapproval and the next charge.
- **Expected:** No charge at the new price before the account's date; the amount mutates seven days before it, after our email, on the same preapproval; on the date the subscription moves to the new version and the charge is the new amount.
- **Evidence:** Announcement and both emails; read-only preapproval, scope row, scheduled change and payment records; card statement.
- **Covers:** AC:B12:8, AC:B12:9; TEST:B12:10, TEST:B12:12. Retirement mutation in production is covered by staging S23 and CI, not a production action.
- **Coverage:**
  - All steps: `sólo MP real`. The mutation order is simulated in S23 step 4, for a retirement only; the price increase is a `hueco` (S23 step 3).

### Sign-off

This part is run **only by the owner** with their card and a pre-approved amount. The observation
from this part — together with the M5 condition (first real charge from a post-cutover account
and seven days of clean daily sweeps) — is what retires `status-needs-smoke-prod` on HOS-1352.

| Date | Executor | PR | Result | Notes |
| --- | --- | --- | --- | --- |
| | | | | |

## Extending this checklist in later phases

Each later phase extends this checklist with its own items (GATE:FP.2 of HOS-1352):
the staging part, executed before merging the phase branch to `staging`, and a production 5c
own to the phase, with the owner's card and an approved amount, after the phase reaches production.
The B9b slice that went to cut (HOS-1588, HOS-1589, HOS-1591) added its item to Part 1; B9b phase 2 (temporary courtesy: pause and resumption, HOS-1590/HOS-1592) adds its own.
B8b (HOS-1579) added S15 to staging and P6 to production.
B8b phase 2 (HOS-1411) is covered by S15, S16 and P6/P7; courtesy pause follows in HOS-1590.
The TEST:B8b:25 row 5 variant (PM-374: pause denied while courtesy remains active) is verified with HOS-1592.
Phase 3 (B10, HOS-1373) starts with HOS-1593: S18 and P9.
Phase 3 (B10, HOS-1373) continues with HOS-1595: S20 and P11.
Phase 3 (B10, HOS-1373) closes with HOS-1596: S21 and P12.
Phase 3 (B13b, HOS-1625): S22 and P13.
Phase 3 (B12, HOS-1375) closes with HOS-1616: S23 and P14.

## Related

- [Billing cron monitors](./cron-monitors.md) — the Sentry Crons and Healthchecks.io checklist. The
  cutover script and its TEST:U3:11/12 smokes were retired with the HOS-1352 cutover tooling (HOS-2804).
- [CLAUDE.md — billing testing](../../CLAUDE.md) — the smoke rule requiring staging and production
  manual verification before merge and production promotion.
