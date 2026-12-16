# Addendum HOS-3104: promo codes from the first payment + automatic referee discount

Status: implemented on `spec/hos-3104-referee-discount` (PR to `epic/HOS-3054-referidos`).
Owner decision: Linear HOS-3104, block "Alcance redefinido por el dueño" (2026-12-16).
This addendum does not change `spec.md`; it records the design and the choices made
inside the owner's scope.

## 1. What changed for the person paying

- The checkout (`POST /api/v1/protected/billing/subscriptions`) takes an optional
  `promoCode`. The code is redeemed on the pending subscription, so the FIRST charge
  is already discounted. Before this, a discount code could only be redeemed on an
  ACTIVE subscription, so the first charge was always at list price.
- An attributed referee buying a MONTHLY plan gets the referral program's discount on
  the first payment automatically. Annual (any non-monthly cycle) gets nothing.
- Abandoning a checkout does not burn a code: the next attempt takes it over.

## 2. Design

### 2.1 The amount sent to the provider

`authorizePendingSubscription` no longer sends the option's list amount. It sends
`resolveAuthorizationAmount` (`subscription/authorization-amount.ts`): the expected
amount policy's `AUTHORIZATION` figure, the same one the reconciliation sweep compares
the preapproval against (list amount with the row's live promos composed, percentages
first, rounded down once). Without promos it equals the list amount, so every caller
behaves as before: the checkout, the retry after a rejected creation (`RECREATE`),
the creations sweep and the succession flows. A row the policy cannot price
(`NOT_COMPARABLE`, e.g. not `PRINCIPAL`) or priced in another currency keeps the list
amount.

### 2.2 Checkout promos, one transaction

`createPendingWithPromos` (`subscription/create-pending-with-promos.ts`) creates the
pending row and calls `attachCheckoutPromos` (`promo/checkout-promos.ts`) in ONE
transaction. A typed code that is refused rolls the row back, so the creations sweep
never finds an attempt priced differently from what the person asked for.

`attachCheckoutPromos` runs three steps, in this order, against the same combination
rules as a redemption on an active subscription (`isCombinable`: `stackable`,
`usableWithAnotherActive`) and the same provider floor (`PROVIDER_AMOUNT_FLOOR_MINOR`):

1. **Carried**: the user's unused discount redemptions from dead attempts of the same
   vertical are moved onto the new row (see 2.4).
2. **Referral**: on a monthly option only, the referee discount (see 2.3).
3. **Typed**: the code the person typed. Refusals are typed errors:
   `PROMO_CODE_NOT_FOUND`, `PROMO_CODE_NOT_FOR_VERTICAL`, `PROMO_CODE_NOT_AVAILABLE`,
   `PROMO_UNSUPPORTED_CURRENCY`, `PROMO_BELOW_PROVIDER_MINIMUM`,
   `PROMO_CODE_ALREADY_REDEEMED`, `PROMO_NOT_COMBINABLE`.

System promos (carried, referral) that do not fit are skipped silently; only the typed
code produces an error. Before touching any attempt, S1 checks that the typed code can
be redeemed at all (`assertTypedCodeRedeemable`). A `REUSE` whose row does not carry
the code typed now becomes a replacement (S39), because the stored link was created
without that discount; before that replacement the full attach is judged in a dry run
(see 2.6, L1), so a code the replacement would refuse never destroys a live checkout
link. On `RECREATE` the code is attached to the kept row, judged with the promos the
row already holds, before the new key is minted.

### 2.3 The referee discount is a system promo code

- `promo_code.system_purpose` (nullable, `REFERRAL_REFEREE` only, DISCOUNT only, by
  CHECK). A code with a system purpose answers `PROMO_CODE_NOT_FOUND` when typed, at
  checkout and on `POST .../promo-redemptions`, so it cannot be guessed or shared.
- `referral_program.referee_promo_code_id` (nullable FK). The program offers a referee
  discount when it is enabled, points at a code, and that code is an open
  `REFERRAL_REFEREE` DISCOUNT inside its window. The quota is ignored for the referee
  code (it is not a public campaign).
- The seed creates `REFERIDO-50` (50%, first charge, `stackable=false`,
  `usableWithAnotherActive=false`) and points the program at it, as baseline and as
  data-migration `0229-hos-3104-referee-promo-code` (dual-write). The columns and the
  `referral_referee_redemption` table come from structural migration
  `0303_empty_silvermane.sql`.
- To change the discount, the admin creates another code with the "referral program"
  purpose in the promo admin and repoints the program in the referral admin form. The
  program update refuses a pointer at anything else (`INVALID_REFERRAL_PROGRAM_INPUT`).
  There is no percent editing and no per-redemption snapshot; nothing creates promo
  rows at runtime.
- **Exclusivity uses the existing flags**: the seeded code is `stackable=false` and
  `usableWithAnotherActive=false`, so a code typed by a referee at a monthly checkout
  is refused `PROMO_NOT_COMBINABLE` by the existing rule, and the referee discount is
  kept. A future referee code created with other flags combines by the same rule.
- **System codes cannot be typed or unlocked (security review)**:
  - Every path that reads a code from text a person typed shares ONE predicate,
    `isTypeablePromoCode` (`promo/typeable-code.ts`): `readPromoCode` (used by the
    checkout `promoCode` and `redeemDiscountCode`), `redeemPromoCode` (dispatch) and
    `redeemTrialExtensionCode`. A code with a `system_purpose` answers
    `PROMO_CODE_NOT_FOUND` before any other check, so the answer is byte-identical to
    a missing code (the trial path no longer says "not a trial extension", which would
    have confirmed that the code exists). The dispatch guard is redundant with the
    `readPromoCode` one behind it; it is kept as defense in depth.
  - Only the referral flow applies a system code, and it reads it BY ID through
    `referral_program.referee_promo_code_id` (`readRefereeProgramCode`), never by text.
  - The program update accepts a pointer only at an existing, open DISCOUNT with
    `system_purpose = 'REFERRAL_REFEREE'`; anything else is 422
    `INVALID_REFERRAL_PROGRAM_INPUT`.
  - The purpose is write-once. Promo-code admin has create, list and close only (no
    edit), and close writes `closed_at`/`closed_by` and nothing else, so no screen can
    turn a system code into a typeable one or the reverse. A wrong code is closed and
    a new one created. The admin list shows a badge on system codes.
- **Eligibility**: the user is the referee of a referral that is not `VOIDED`, and no
  subscription of the user has a covered period with a payment (aligned with the
  "prior subscriber" rule). **Once per user, ever**: the new table
  `referral_referee_redemption` (unique `user_id`, `referral_id`,
  `promo_redemption_id`) records the redemption the referee got. A race between two
  checkouts loses on the unique key and attaches nothing.

### 2.4 Abandoned checkouts do not consume a code

A redemption is carriable when it is not ended, its subscription is the user's
`PRINCIPAL` in `ABANDONED`, `CANCELLED` or `CHARGE_DECLINED`, that subscription has no
covered period, and no charge was ever recorded against the redemption. Carrying moves
the redemption to the new row and resets `remaining_charges` to `initial_charges`.
Typed codes follow the same vertical; the referee discount follows the referee across
verticals but only onto a monthly option, only when the code is valid for the new
vertical, and, from another vertical, only off an `ABANDONED` or `CANCELLED` attempt
(see 2.6, M2).

Known residual edge: if an old, replaced preapproval is still approved and charged by
the provider, that charge lands on the `ABANDONED` row at the discounted amount after
the redemption moved. Reconciliation marks it (`DIVERGENCIA_DE_MONTO`), as it does for
any charge on an abandoned attempt today.

### 2.5 Lie M6: the first charge can arrive before the authorization

P1 spends the promo on a credited charge and runs S30 after its commit. S30 only acts
on `ACTIVE`/`GRACE_PERIOD`; when the first charge is credited while the row is still
`PENDING_AUTHORIZATION`, S30 answered `NOT_APPLICABLE` and nothing ran it again, so
the preapproval would have kept the discounted amount forever.

`catchUpPromoExhaustion` (`promo/promo-exhaustion-catch-up.ts`) runs from
`afterSubscriptionActivated`, after the activation commit. It runs S30 for every
redemption of the subscription that a charge exhausted (counter 0, not ended, at least
one ledger row) and that has no recorded S30 decision (`domain_event`
`subscription.amount_mutation_decided`, reason `S30`, correlation = redemption id).
That makes it idempotent: a second activation, a replay, or a P1 whose S30 already ran
find the decision and do nothing. A failure is logged and does not undo the activation;
reconciliation still catches a divergent amount.

### 2.6 Review fixes (PR `fix/hos-3104-review-findings`)

- **H1, the kept row's promos count.** `attachCheckoutPromos` starts the accepted set
  with the target row's live promos (`readLivePromos` in the same transaction), not
  empty. On `RECREATE` a typed code is therefore judged by `isCombinable` and the
  provider floor against, for example, the `REFERIDO-50` already on the row, which is
  what `authorizePendingSubscription` composes. For a new row the set is empty, as
  before.
- **M1, a non-discount code at checkout is "not found".** `readCheckoutPromoCode`
  (`promo/checkout-promo-code.ts`) answers a code whose effect is not `DISCOUNT` (a
  `TRIAL_EXTENSION`) with NOT_FOUND `PROMO_CODE_NOT_FOUND` (404), instead of reaching
  `readPromoCode`'s INTERNAL_ERROR invariant (500). Same answer as an unknown code, so
  the code's existence is not confirmed. `readPromoCode` itself is unchanged: on
  `redeemDiscountCode` the dispatch already routes by effect, so its 500 stays a real
  invariant there.
- **M2, no carry off a preapproval that may still charge.** A `CHARGE_DECLINED`
  attempt holds an APPROVED preapproval Mercado Pago may retry. Only
  `closeDeclinedAttempts`, which runs at the start of a checkout of ITS vertical,
  confirms it cancelled. `readCarriableRedemptions` now takes the target vertical and
  an `acrossVerticals` flag: same-vertical dead attempts in any dead status (the
  declined ones were confirmed cancelled moments before), other verticals only in
  `CROSS_VERTICAL_CARRY_STATUSES` (`ABANDONED`, `CANCELLED`). It also requires the
  code to be valid for the target vertical.
- **L1, refuse before replacing.** Before `replacePendingAttempt` cancels the live
  preapproval, S1 runs `attachPromoToKeptPending({ dryRun: true })` on the row about to
  be replaced: the real attach, rolled back. The replacement carries every unused
  promo of that row and has the same billing option (reuse requires it), so judging
  the code against that row is judging it against what the new attempt will hold.
  `PROMO_NOT_COMBINABLE`, `PROMO_BELOW_PROVIDER_MINIMUM` and
  `PROMO_CODE_ALREADY_REDEEMED` are refused with the attempt and its preapproval
  untouched. Chosen over splitting `attachCheckoutPromos` into plan and write phases:
  one code path judges both, so the preflight cannot drift from the real attach.
- **L2, resubmitting a held code is idempotent.** `assertTypedCodeRedeemable` skips
  the availability check (quota, window) when the user already holds the code unused
  on an unpaid attempt of the vertical (`holdsUnusedRedemption`): the user's own
  redemption counts in the quota, and the window may have closed after the attach. In
  `attachCheckoutPromos` a typed code the row already holds is a no-op, like a carried
  one.
- **L3, the referee code's verticals.** `readRefereeProgramCode` takes an optional
  `vertical`; the checkout passes it, and a code restricted to other verticals is not
  applied. The public offer reads (no vertical) are unchanged.

Tests: `packages/service-core/test/integration/services/checkout-promos-review.test.ts`
and `apps/api/test/integration/billing-subscription/checkout-non-discount-code.test.ts`.

## 3. Surfaces

- API: `promoCode` on the checkout; `GET /api/v1/public/referrals/referee-offer`
  (the program's offer, no session, `no-store`); `GET
  /api/v1/protected/referrals/referee-discount` (eligibility + offer for the signed-in
  user, `private, no-store`). A valid referral link now redirects to
  `/{lang}/auth/signup/?referral=1` so the signup page can show the offer without
  reading the HttpOnly cookie. Admin promo codes expose `systemPurpose`; the admin
  referral program exposes `refereePromoCodeId`.
- Web (client islands, pages stay session-blind): promo-code input on the checkout;
  referee notice on plans and checkout with the "monthly plans only" note; offer
  banner on the signup page reached from a referral link.
- Admin: "reserve for the referral program" on promo-code creation; referee code
  select on the referral program card.

## 4. Staging smoke for HOS-3104

Run against `https://staging.hospeda.com.ar` with the MercadoPago sandbox. The owner
does the logins and the payments; everything else is done by the agent. Before
starting, confirm the staging deploy runs the PR's merge commit.

Preparation (agent, `hops --target=staging psql` on the VPS):

1. Confirm the seeded code and the pointer:
   `select code, value, system_purpose, stackable, usable_with_another_active from promo_code where system_purpose is not null;`
   and `select enabled, referee_promo_code_id from referral_program;` (expect
   `REFERIDO-50`, 50, `REFERRAL_REFEREE`, false, false; program pointing at it).
2. In admin, create a typed code `SMOKE3104-20` (20%, first charge, all verticals,
   stackable and combinable) for step B.

A. Referee, monthly, discount on the first payment

1. Agent: from a referrer account (owner logs in), copy the referral link from Mi
   Cuenta.
2. Owner: open the link in a private window. Expect the signup page with the banner
   "50% off your first monthly payment". Sign up a NEW account and verify its email.
3. Owner: go to Planes, choose an accommodation plan, MONTHLY option. Expect the
   referee notice on the plan page and the checkout.
4. Owner: continue to MercadoPago. Expect the MP checkout to show HALF the list price.
   Pay with a sandbox test card.
5. Agent: after the webhook, check
   `select status from subscription where id = '<id>';` is `ACTIVE`, the first payment
   amount is half the list price, `promo_redemption.remaining_charges = 0`, one
   `referral_referee_redemption` row for the user, and a
   `subscription.amount_mutation_decided` event with reason `S30` for that
   subscription.
6. Agent: read the preapproval in MP (`hops` / provider read). Expect
   `transaction_amount` back at the FULL list price. Both notice orders count (lie M6):
   if the payment notice arrived before the authorization notice, the S30 event is
   written at activation (catch-up), not at the credit.

B. Generic code at the first payment

1. Owner: with another new account (not referred), choose a MONTHLY plan and type
   `SMOKE3104-20` in the promo field. Expect the MP checkout at 80% of the list price.
2. Owner: type an unknown code (`NOPE-3104`). Expect an inline "code not found" error
   and no redirect.
3. Owner: type `REFERIDO-50`. Expect the same "code not found" error.
4. Owner: pay the 80% checkout. Agent: verify the payment amount, then the preapproval
   amount back at list price after the first charge.

C. Annual gets nothing

1. Owner: with a third referred account, choose an ANNUAL option. Expect the note
   "the referral discount applies only to monthly plans" and the MP checkout at the
   full annual price. Do not pay; leave it.

D. Abandoned checkout keeps the discount

1. Owner: with a fourth referred account, start a MONTHLY checkout, close MP without
   paying. Start again with a different payer email.
2. Agent: the first subscription is `ABANDONED`; the redemption now sits on the new
   one; still one `referral_referee_redemption` row. Owner: the MP checkout shows half
   price again.

E. Admin

1. Agent: in admin, create a second referral code (e.g. 30%, "reserve for the referral
   program") and repoint the program to it in the referral program card. Expect the
   card to show "30% · first charge". Expect a non-system code not to appear in the
   select.
2. Agent: open `/api/v1/public/referrals/referee-offer`: value 30. Repoint back to
   `REFERIDO-50`.

Sign-off: record the result per part (A to E) on the Linear issue with `/smoke`.
