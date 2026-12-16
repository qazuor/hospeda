---
title: Customer referral program — a customer brings another and earns a free month
linear: HOS-3054
statusSource: linear
created: 2026-12-15
type: feature
areas:
  - db
  - billing
  - api
  - web
  - admin
  - auth
children:
  - HOS-3055  # 1 · data model and program configuration
  - HOS-3056  # 2 · link, cookie and signup attribution
  - HOS-3057  # 3 · qualification on first charge, void on refund/chargeback
  - HOS-3060  # 4 · reward engine (cron, courtesy, trial extension, banked month)
  - HOS-3061  # 5 · "you earned a free month" email
  - HOS-3058  # 6 · "Referidos" section in Mi Cuenta
  - HOS-3059  # 7 · admin: list, void, program configuration
branch: epic/HOS-3054-referidos
smokeGates:
  # The reward pauses a real MercadoPago preapproval (temporary courtesy).
  # The fake reproduces the measured behaviour, but the pause/resume cycle
  # against the real sandbox is the gate (CLAUDE.md, billing smoke checklist).
  - status-needs-smoke-staging
---

# Customer referral program

## 1. Summary

Every customer who can refer gets a personal link. When someone signs up through
that link and becomes a paying customer, and the payment survives a hold period,
the referrer earns one free month. The reward is granted automatically with the
existing temporary courtesy mechanism (or a trial extension when the referrer is
still in trial). When the reward cannot be applied right away it is banked and
retried, so no earned reward is ever lost.

The epic is developed on the umbrella branch `epic/HOS-3054-referidos` and reaches
`staging` as ONE pull request when the MVP is complete (DEC-CI-001).

## 2. Problem

Hospeda has no way to reward customers who bring new customers. Word of mouth is
the main acquisition channel in the Litoral region, and today it goes unmeasured
and unrewarded. There is no referral concept anywhere in the codebase (verified
2026-12-15: no table, route, schema, spec or Linear issue).

## 3. Goals

- G-1 Each eligible user has a stable, opaque, shareable referral link.
- G-2 A signup that arrives through a link (email or OAuth) is attributed to the
  referrer for the configured cookie lifetime.
- G-3 A referral qualifies only after the referee's first credited charge
  survives the hold period.
- G-4 The referrer is rewarded automatically, idempotently, within the annual cap.
- G-5 A reward that cannot be applied is banked and retried, never dropped.
- G-6 The customer sees their link, referrals and rewards in Mi Cuenta.
- G-7 Admins can list, void and configure the program.

## 4. Non-goals

- NG-1 Any incentive for the referee (owner decision D5; phase-2 candidate:
  +15 trial days).
- NG-2 Tiered rewards (e.g. 3 referrals = an extra month).
- NG-3 Program metrics dashboards (analytics facts may be emitted, nothing more).
- NG-4 Cash payouts, credit balances in money, or commissions.
- NG-5 Detecting "same person, second account" through provider data. It is not
  possible: MercadoPago does not return the payer email and the declared payer
  email is never identity (CLAUDE.md, billing model facts).

## 5. Current baseline

- **Free months already exist** as the temporary courtesy:
  `grantTemporaryCourtesy` in
  `packages/service-core/src/services/billing/subscription/grant-temporary-courtesy.service.ts`.
  It pauses the MercadoPago preapproval (a paused preapproval does not charge,
  PS-2) and Hospeda sustains service itself (DEC-GRANT-003). Outcomes:
  `GRANTED`, `EXTENDED`, `REFUSED`, `NOT_APPLIED`, `LOST_RACE`. Refusals:
  `NOT_PRINCIPAL`, `NOT_MONTHLY`, `MONTHS_INVALID`, `SUBSCRIPTION_PAUSED`,
  `NOT_ELIGIBLE`, `LIVE_GRANT_ANCHOR`, `NO_PROVIDER_LINK`. `grantedBy` is a FK to
  `users.id` and `reason` is required. Its only caller today is the SUPER_ADMIN
  route (DEC-GRANT-002, `PermissionEnum.BILLING_GRANT_COMPLIMENTARY`).
- **MercadoPago limits** (DEC-GRANT-003): no $0 charge (floor ARS 15, PC-2), no
  skipping or moving a charge (EX-34), no free trial on a live preapproval
  (EX-35), every amount change emails the payer (CT-3). Pause is therefore the
  only clean way to give a free month.
- **Trial extension**: `extendTrial` in `packages/verticals/src/trial/trial-extension.ts`,
  idempotent through `redemptionKey`.
- **First charge**: `creditPayment` in
  `packages/service-core/src/services/billing/payment/credit-payment.service.ts`
  writes `covered_period`, the receipt and the `billing.payment-credited` email in
  one transaction, exposes a `beforeCommit` port, and after commit emits the
  `CHARGE_CREDITED` fact with `isFirstCharge`.
- **Lossy channels**: the billing fact sink is an analytics forwarder and the
  coverage notice registry is in-process with no durable delivery by design
  (DEC-ARCH-009). Neither may carry anything that results in a reward.
- **Refunds and chargebacks**: `refund/refund-machine.ts`
  (`REQUESTED → CONFIRMED → EXECUTED|FAILED`), `refund-chargeback.ts`. There is
  no business "payment is final after N days" rule; the only window is the
  provider's 180 days (`PROVIDER_REFUND_WINDOW_DAYS`).
- **Signup**: Better Auth `databaseHooks.user.create.after` in `apps/api/src/lib/auth.ts`
  has the real user id and request context and already runs non-blocking side
  effects (`grantBaselineUserRole`, `captureSignupCompleted`). Better Auth
  rejects unknown body fields, so attribution must travel in a cookie.
- **`users.slug`** is `<name-or-email-local-part>-<8 chars>`: guessable and leaks
  personal data. It must not be the referral code.
- **Email**: transactional outbox (`emailOutboxModel.enqueue` with a `dedupKey`),
  catalog entries in `packages/notifications/src/catalog/entries/outbox-billing-signup.ts`,
  renderers in `packages/notifications/src/services/outbox/billing-signup-renderers.tsx`.
- **Admin model to copy**: `apps/admin/src/features/billing-promo-codes/` and
  `apps/admin/src/routes/_authed/billing/promo-codes.tsx`.

## 6. Owner decisions (2026-12-15)

| Id | Decision |
|---|---|
| D1 | Referrer reward: **1 free month** through the temporary courtesy. When not applicable (annual plan, customer pause, no subscription, live permanent grant, non-card) it is **banked** (`BANKED_MONTH`, `PENDING_APPLICATION`) and a cron retries. |
| D2 | Who can refer: **paying customers and users in trial**, in any vertical. A referrer in trial is rewarded with **+30 trial days** (1 month). |
| D3 | The reward is **automatic**, an explicit exception to DEC-GRANT-002. Admins can void a referral or a reward before it is applied. |
| D4 | Values live in the DB (`referral_program`), never in code (G7): 1 month per referral; hold = whichever comes first of a **second credited charge** or **30 days after the first charge** without refund or chargeback; a refund or chargeback before that voids the referral; **cap 6 rewarded months per referrer per rolling year**; over-cap referrals are recorded as `OVER_CAP`, not rewarded; referral cookie lifetime **30 days**. |
| D5 | No incentive for the referee in the MVP. |
| D6 | Delivery: umbrella branch `epic/HOS-3054-referidos`; one child issue per part; children PR into the umbrella; one PR to `staging` when the MVP is complete. |

## 7. Proposed design

### 7.1 Lifecycle

```text
link visit ──cookie(30d)──► signup ──► referral SIGNED_UP
                                         │ first credited charge (in creditPayment tx)
                                         ▼
                                      QUALIFYING ──refund/chargeback──► VOIDED
                                         │ hold met (2nd charge | 30 days clean)
                                         ▼
                                      QUALIFIED ──cap exceeded──► reward OVER_CAP
                                         │ reward created
                                         ▼
                                      REWARDED  (reward APPLIED | PENDING_APPLICATION)
```

Admin void is allowed from `SIGNED_UP`, `QUALIFYING` and `QUALIFIED`, and on a
reward while it is `PENDING_APPLICATION`.

### 7.2 Attribution (HOS-3056)

1. `apps/web` route `/r/[code]` (no session read; passes the session-blind guard)
   sets the first-party cookie `hospeda_ref=<code>` with `Max-Age` from
   `referral_program.cookie_days`, `SameSite=Lax`, `Secure`, `HttpOnly`, on the
   domain shared with the API, then redirects to the signup page. An unknown or
   malformed code redirects without setting the cookie. A newer link overwrites
   an older cookie (last click wins).
2. `user.create.after` reads the cookie from the request context and calls a
   service `attributeReferral({ refereeUserId, code })`. It is non-blocking:
   any failure is logged and the signup continues.
3. The service refuses (records nothing) when the code is unknown, when it
   belongs to the referee (self-referral), or when the referee already has a
   referral row. A referee who later turns out to have had a prior subscription
   is voided at qualification time (`PRIOR_SUBSCRIBER`).
4. The referrer's code is generated lazily (first call to
   `GET /protected/referrals/me`), opaque, uppercase base32 without ambiguous
   characters, 8 characters, unique.

The cookie lifetime is read at request time from `referral_program`, so the
web route needs a public read of that one value (or the API sets the cookie
through a public redirect endpoint; the child issue picks one and records why).

### 7.3 Qualification (HOS-3057)

- A port `referralQualification` is injected into `creditPayment` and runs in
  `beforeCommit`: when the credited charge is the payer's first (`isFirstCharge`)
  and the payer has a `SIGNED_UP` referral, it moves it to `QUALIFYING` and
  stores `first_charge_payment_id` and `first_charge_at`. Idempotent on replays.
- The refund and chargeback paths call `voidReferralForPayment({ paymentId })`
  inside their own transactions: a `QUALIFYING` referral whose first charge is
  refunded or charged back becomes `VOIDED` (`REFUNDED` / `CHARGEBACK`).
- Prior subscription check: if the referee had any subscription before the one
  being charged, the referral becomes `VOIDED` (`PRIOR_SUBSCRIBER`).
- **Hold shortcut by a second charge (decision of the HOS-3060 review, M4).** The
  second credited charge that meets the hold early must be a **renewal of the
  same subscription** as the first charge: same `subscription_id`, a later
  covered period credited after `first_charge_at`, `SUCCEEDED` with
  `refunded_amount = 0`, no `EXECUTED` refund and no `CONTRACARGO` mark. A charge
  on another subscription, even another PRINCIPAL, no longer meets the hold early:
  the referral waits for `hold_days`. `readHasSecondCharge` is the single reader,
  used by this void window and by the sweep's hold step, so both agree. A refund
  or chargeback of the second charge while the referral is still `QUALIFYING`
  takes that charge out of the hold; the sweep re-evaluates every `QUALIFYING`
  referral each run. Once `QUALIFIED`/`REWARDED`, later events change nothing (D4).

### 7.4 Reward engine (HOS-3060)

New cron `referral-qualification-sweep` (registered in
`apps/api/src/cron/schedules.manifest.ts`, file named after the job), hourly at
minute 43 (`43 * * * *`, `exclusive`: it reaches Mercado Pago, so it owns a free
minute in the MP stagger guard). Code: `sweepReferrals` in
`packages/service-core/src/services/billing/referral/referral-reward-engine.service.ts`.
Each item runs in its own transaction; one failure is logged and retried next
run. Every pass re-reads the status under the `referral` row lock (`FOR NO KEY
UPDATE`) and writes conditionally on it, so two sweeps never act twice.

0. **Reconcile** what the HOS-3057 savepoint isolation can lose:
   - a `SIGNED_UP` referral whose referee has a credited PRINCIPAL charge credited
     after the referral existed is qualified as P1 would have done
     (`QUALIFYING`, `first_charge_at` = that charge's credit instant), or voided
     `PRIOR_SUBSCRIBER` when another subscription was paid before it;
   - a `QUALIFYING` referral whose first charge has an executed refund or a
     `CONTRACARGO` mark is passed through `voidReferralForPayment`, judged at the
     event time (so a refund inside the hold voids even when the sweep runs after
     it).
   The `SIGNED_UP` repair only lists referrals the repair would act on (the
   referee's earliest PRINCIPAL charge since the referral is the first charge of
   its subscription), credited within the last 90 days
   (`REFERRAL_QUALIFICATION_REPAIR_WINDOW_DAYS`); an older loss needs an operator.
1. **Hold**: `QUALIFYING` → `QUALIFIED` when the referee has a second credited
   charge that is a renewal of the first charge's subscription and whose money
   stayed (§7.3, M4), or `first_charge_at + hold_days` has passed. The hold is
   measured by time, never by the cron having run.
2. **Eligibility and cap** (one transaction per referral: `referral` lock, then a
   per-referrer advisory lock that serializes cap decisions):
   - D2 is re-checked with `ReferralEligibilityReader.readFacts` (`@repo/db`),
     plus "the referrer is neither soft-deleted nor under a live ban". An
     ineligible referrer gets nothing written: the referral stays `QUALIFIED` and
     is re-evaluated every run, so it is rewarded once the referrer is eligible
     again and consumes no cap meanwhile. A referrer whose subscription is paused
     by a live courtesy reads as not paying and waits like this.
   - Cap: the `months` of the referrer's `referral_reward` rows created in the
     last 365 days, excluding `VOIDED` **and** `OVER_CAP` (counting `OVER_CAP`
     would extend the block another 365 days for each over-cap referral). If
     `months_in_window + reward_months > annual_cap_months` the reward is created
     `OVER_CAP` (kind `BANKED_MONTH`, nothing granted, no email). With the seeded
     values the sixth month is granted and the seventh is `OVER_CAP`.
   - While `referral_program.enabled` is false no new reward is created;
     reconciliation, hold and banked retries keep running.
   - Otherwise the reward is created `BANKED_MONTH` / `PENDING_APPLICATION`
     (`created_at` = the sweep clock, which the cap window reads). In every
     created case the referral becomes `REWARDED` in the same transaction.
3. **Apply** (first attempt right after creation, then every run): reserve →
   call → confirm. No lock is held across the provider call.
   - Reserve: lock `referral` then `referral_reward` (`FOR NO KEY UPDATE`),
     require `PENDING_APPLICATION`, pick the target and write an in-flight claim
     in `last_refusal_reason`, dated by `last_attempt_at`:
     `IN_FLIGHT:COURTESY:<subscriptionId>:<liveGrantId|none>:<liveGrantMonths>:<nonce>`
     or `IN_FLIGHT:TRIAL:<vertical>:<nonce>`. The courtesy claim records a
     snapshot of the courtesy grant live on the subscription; the nonce makes
     every claim distinct. A fresh claim (younger than 30 minutes) makes a
     concurrent sweep skip the row, and an admin void is refused with 409
     `REFERRAL_REWARD_IN_FLIGHT` while it is fresh.
   - The claim is a **fenced lease** (security review). The call is bounded by
     `REFERRAL_CALL_TIMEOUT_MS` (5 minutes, at most a third of the 30-minute
     stale window) counted from the claim; the engine stops waiting after it
     and keeps the claim. `grantTemporaryCourtesy` gets the same instant as
     `deadlineAt`: past it, it neither starts the MercadoPago pause nor commits
     (checked under the subscription row lock right before its writes).
     Invariant: **stale ⇒ the original call has finished or been fenced.** The
     HTTP pause itself cannot be aborted (`PaymentProvider.pause` takes no
     signal); a pause MercadoPago applied after the fence stays unrecorded,
     with a reconciliation mark, and the month stays banked until it resolves.
   - Target, candidates in order (review M3): (1) the first PRINCIPAL the
     courtesy preflight accepts (`preflightTemporaryCourtesy`, the same checks
     `grantTemporaryCourtesy` runs: monthly `ACTIVE` with no open pause, or
     already paused by a courtesy with a live grant, S34) →
     `grantTemporaryCourtesy({ months: reward_months, grantedBy: SYSTEM_USER_ID,
     reason: 'referral:<referralId>' })`; (2) the running trial → `extendTrial`
     by `reward_months * 30` days with `redemptionKey = referral:<referralId>`;
     (3) nothing: stays banked without a call, with the first PRINCIPAL's
     refusal (`COURTESY_REFUSED:<reason>`), `NO_SUBSCRIPTION` or
     `REFERRER_INACTIVE`. So an annual PRINCIPAL never hides a monthly one in
     another vertical, and a PRINCIPAL in grace never hides a running trial.
   - Confirm: same locks; `UPDATE … WHERE status = 'PENDING_APPLICATION' AND
     last_refusal_reason = <our claim>`. `GRANTED`/`EXTENDED` → `COURTESY_MONTH`,
     `APPLIED`, `courtesy_grant_id`; `ACCEPTED` → `TRIAL_EXTENSION`, `APPLIED`,
     `trial_id`. `REFUSED` (every reason), `NOT_APPLIED`, `LOST_RACE` or a trial
     rejection → stays `BANKED_MONTH`, `PENDING_APPLICATION`,
     `last_refusal_reason` = the reason, retried next run. A call that **throws**
     keeps its claim (review M2): the outcome is unknown, so the target is never
     released for a re-pick; the claim is resumed once stale. An admin void over
     a claim that went stale during the call wins: the outcome is logged, not
     written.
   - A claim older than 30 minutes belongs to a dead or failed sweep and always
     resumes the target it recorded. A trial claim calls `extendTrial` again with
     the same key (idempotent). A courtesy claim (review H2) is confirmed from the
     grant whose reason is `referral:<referralId>` if one exists; retried on the
     same subscription when the state proves nothing was applied (an S9 snapshot
     with no open pause); otherwise, and always for an S34 snapshot (the
     extension carries no key of ours, so unchanged months cannot prove a slow
     call will not still land), it becomes `STUCK_IN_FLIGHT:<claim>`, is never retried, and the
     admin referrals list flags it "needs review". Granting twice is worse than a
     month settled by hand.
   - Rotation (review H1): every list is capped at the batch size and ordered
     least recently evaluated first. Referrals rotate by `updated_at`, which the
     sweep stamps on every evaluation, no-ops included; pending rewards rotate by
     `last_attempt_at ASC NULLS FIRST`, stamped on every attempt. Rows that never
     resolve cannot starve fresh ones. The cron stops starting new items on its
     signal or 30 s before its deadline and reports the partial counts.
4. **Email**: `referral.reward-earned` is enqueued in the transaction that writes
   the reward's first durable outcome (applied, trial or banked variant; a
   transient `NOT_APPLIED`/`LOST_RACE` bank sends nothing yet, so it never uses
   up the dedup key before the retry that applies the month), with
   `buildReferralRewardEarnedDedupKey({ referrerUserId, referralId })`. Later
   retries enqueue against the same key, so the referrer gets exactly one email
   per referral. The referee is named by `maskFirstName`, falling back to a
   neutral "someone" per locale. The courtesy's resume date is the Argentine
   calendar day (`America/Argentina/Buenos_Aires`).

The system user is the seeded `SYSTEM_USER_ID` (`a0000000-0000-4000-8000-000000000001`);
the sweep refuses to start if it is missing. The exception to DEC-GRANT-002 is
recorded as a new decision in
`.specs/HOS-1352-billing-verticals-redesign/spec-consolidada/01-decisiones-vigentes.md`.

### 7.5 Customer UI (HOS-3058)

`GET /api/v1/protected/referrals/me` returns `{ eligible, link, code,
referrals: [{ status, createdAt, qualifiedAt, rewardKind, rewardStatus }],
summary: { monthsApplied, monthsBanked, capRemainingMonths } }`. Referees are
never identified beyond a masked first name (no email). The Mi Cuenta section
is a React island built with the account kit, shown only when `eligible`.

### 7.6 Admin (HOS-3059)

`/api/v1/admin/billing/referrals` (list, filters by status and referrer),
`POST .../:id/void` (reason required), `POST .../rewards/:id/void`,
`GET|PATCH .../program`. New permission `BILLING_MANAGE_REFERRALS`. Screen
modeled on `billing-promo-codes`.

## 8. Data model / contracts (HOS-3055)

All tables singular, under `packages/db/src/schemas/vertical/` (billing side of
the boundary; verticals never import them).

**`referral_program`** — one row (singleton, `id` fixed)

- `reward_months` int not null (1)
- `hold_days` int not null (30)
- `annual_cap_months` int not null (6)
- `cookie_days` int not null (30)
- `enabled` boolean not null (true)
- `updated_at`, `updated_by`

**`referral_code`**

- `id` uuid pk, `user_id` uuid unique FK users, `code` varchar(16) unique,
  `created_at`

**`referral`**

- `id` uuid pk
- `referrer_user_id` FK users, `referee_user_id` FK users **unique**
- `code` varchar(16)
- `status` enum `SIGNED_UP | QUALIFYING | QUALIFIED | REWARDED | VOIDED`
- `first_charge_payment_id` FK payment null, `first_charge_at` null
- `qualified_at` null, `rewarded_at` null
- `voided_at` null, `voided_reason` enum `SELF | PRIOR_SUBSCRIBER | REFUNDED |
  CHARGEBACK | ADMIN` null, `voided_by` null
- `created_at`, `updated_at`
- check: `referrer_user_id <> referee_user_id`

**`referral_reward`**

- `id` uuid pk, `referral_id` FK referral **unique**, `referrer_user_id`
- `kind` enum `COURTESY_MONTH | TRIAL_EXTENSION | BANKED_MONTH`
- `status` enum `PENDING_APPLICATION | APPLIED | VOIDED | OVER_CAP`
- `months` int, `courtesy_grant_id` FK null, `trial_id` FK null
- `last_attempt_at`, `last_refusal_reason` null, `applied_at` null
- `voided_at`, `voided_by` null, `created_at`, `updated_at`

Zod schemas and enums live in `@repo/schemas`. The `referral_program` row and the
system user are seed data bound for live environments: baseline **and**
data-migration (dual-write rule).

## 9. Acceptance criteria

### Data (HOS-3055)

- AC-1 Migration generated with `pnpm db:generate`; the drift guard is green.
- AC-2 Baseline seed and data-migration create the `referral_program` row with
  D4 values and the system user; `check-seed-dual-write` is green.
- AC-3 No reward value appears as a constant in code (`check:commercial-values`
  green).

### Attribution (HOS-3056)

- AC-4 Visiting `/r/<valid code>` sets `hospeda_ref` for 30 days and redirects to
  signup; an invalid code sets nothing.
- AC-5 An email signup and an OAuth signup with the cookie each create exactly
  one `SIGNED_UP` referral.
- AC-6 Self-referral and a second referral for the same referee create nothing.
- AC-7 A failure in attribution never fails the signup.

### Qualification (HOS-3057)

- AC-8 The first credited charge of a referee moves the referral to
  `QUALIFYING` in the same transaction; replaying the notice changes nothing.
- AC-9 A refund or chargeback of that charge before the hold voids it.
- AC-10 A referee with a prior subscription is voided `PRIOR_SUBSCRIBER`.

### Rewards (HOS-3060)

- AC-11 After a second credited charge, or 30 clean days, the sweep grants one
  courtesy month to an eligible monthly referrer; running the sweep twice grants
  once.
- AC-12 A referrer in trial gets +30 trial days.
- AC-13 Each courtesy refusal reason banks the month; a banked month is applied
  on a later run once the referrer becomes eligible.
- AC-14 The seventh month within a rolling year is recorded `OVER_CAP` and not
  granted.
- AC-15 `LOST_RACE` is retried on the next run.
- AC-16 The DEC-GRANT-002 exception is recorded in `01-decisiones-vigentes.md`.

### Email (HOS-3061)

- AC-17 One `referral.reward-earned` email per rewarded referral, in es/en/pt,
  with variants applied / trial / banked, never exposing the referee's email.

### Mi Cuenta (HOS-3058)

- AC-18 An eligible user sees their link, can copy it, and sees each referral's
  status and the summary; an ineligible user does not see the section.
- AC-19 The route answers 401 for guests and `eligible: false` (no code
  generated) for ineligible users.

### Admin (HOS-3059)

- AC-20 Admins with `BILLING_MANAGE_REFERRALS` can list, filter, void (with
  reason) and edit program values; others get 403 before any lookup.
- AC-21 A reward that is already `APPLIED` cannot be voided from the admin.

### Epic

- AC-22 The umbrella PR to `staging` is green and the staging smoke (link →
  signup → sandbox charge → hold forced with the test clock or a short
  `hold_days` → courtesy pause visible in MP sandbox) is signed off.

## 10. Risks

- R-1 **Fraud with second accounts.** Mitigated by the hold, the annual cap, the
  prior-subscriber check and admin void; not eliminable (NG-5).
- R-2 **Pausing a referrer blocks upgrades and card changes for a month**
  (queued until resume, DEC-GRANT-003). Accepted; the email says when service
  resumes.
- R-3 **Cookie scope**: if web and API do not share a registrable domain in some
  environment (local ports, preview hosts) the cookie is not seen by the API.
  Local development must be checked explicitly.
- R-4 **Automatic grants bypass a SUPER_ADMIN-only control.** Bounded by D4
  values living in the DB and by the admin void.

## 11. Open questions

None blocking. The cookie-setting mechanism (web route reading the program row
vs. an API redirect endpoint) is decided in HOS-3056 and recorded there.

## 12. Implementation notes

- Order: HOS-3055 first; then 3056, 3057, 3061, 3058, 3059 in parallel; then 3060.
- Every child branch is cut from `epic/HOS-3054-referidos` and PRs back into it.
  `staging` is merged into the umbrella periodically.
- Billing services go under `packages/service-core/src/services/billing/referral/`.
- Tests use `@repo/test-clock` and `@repo/payments/fake` with lies on.
- Run the repo guards (`pnpm check:guards`) before each PR.

## 13. Linear

Canonical tracking: HOS-3054 (umbrella), children HOS-3055, HOS-3056, HOS-3057,
HOS-3060, HOS-3061, HOS-3058, HOS-3059.
