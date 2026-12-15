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

### 7.4 Reward engine (HOS-3060)

New cron `referral-qualification-sweep` (registered in
`apps/api/src/cron/schedules.manifest.ts`, file named after the job), hourly:

1. **Hold**: `QUALIFYING` → `QUALIFIED` when the referee has a second credited
   charge, or `first_charge_at + hold_days` has passed with no refund or
   chargeback on the first charge.
2. **Cap**: count the referrer's rewards created in the last 365 days (excluding
   `VOIDED`). If `count * reward_months >= annual_cap_months`, the reward is
   created as `OVER_CAP` and nothing is granted.
3. **Grant** (one transaction per referral, row-locked):
   - Referrer has an active trial and no paid subscription → `extendTrial`
     by `reward_months * 30` days, `redemptionKey = referral:<id>` →
     `TRIAL_EXTENSION`, `APPLIED`.
   - Referrer has an eligible subscription → `grantTemporaryCourtesy({ months:
     reward_months, grantedBy: <system user>, reason: 'referral:<id>' })`.
     `GRANTED`/`EXTENDED` → `COURTESY_MONTH`, `APPLIED`, store
     `courtesy_grant_id`. `LOST_RACE` → leave for the next run.
     `REFUSED`/`NOT_APPLIED` → `BANKED_MONTH`, `PENDING_APPLICATION` with the
     refusal reason.
   - Referrer has neither → `BANKED_MONTH`, `PENDING_APPLICATION`.
   - The referral becomes `REWARDED` in the same transaction, and the
     `referral.reward-earned` email is enqueued with
     `dedupKey = referral-reward:<referralId>`.
4. **Retry banked**: every `PENDING_APPLICATION` reward is retried with the same
   rules; on success it becomes `APPLIED` (kind updated to what was applied).

The system user is a seeded, non-login user (`system@hospeda.internal` style,
deterministic id) used only as `grantedBy`. The exception to DEC-GRANT-002 is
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
