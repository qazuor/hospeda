# Addendum HOS-3103 · Progress emails to the referrer

Child of HOS-3054. This addendum records the design and the decisions taken while
implementing HOS-3103. It does not edit `spec.md`.

## What ships

Four progress emails to the referrer, through the transactional outbox. Each is sent
at most once per referral.

| Kind | Trigger | Where |
|---|---|---|
| `SIGNED_UP` | The attribution is created (`attributeReferral` → `ATTRIBUTED`). | `referral-attribution.service.ts`, via the `notifySignedUp` dependency |
| `FIRST_PAYMENT` | The referral moves `SIGNED_UP` → `QUALIFYING` on the first credited charge, or in the sweep's repair of a lost qualification. A `PRIOR_SUBSCRIBER` void sends nothing. | `referral-qualification.service.ts`, `repairReferralQualification` |
| `MONTH_BANKED` | A reward application banks the month for a durable reason (`isDurableBankReason`). Transient reasons (`COURTESY_NOT_APPLIED`, `COURTESY_LOST_RACE`) send nothing. | `referral-reward-confirm.ts` (`bankWithoutCall`, `confirmReferralAttempt`) |
| `CAP_REACHED` | The reward is recorded `OVER_CAP`. | `createReferralReward` |

`credit-payment.service.ts` is untouched. The first-payment hook lives in the
qualification step that P1 already runs.

## Design

- **One template, `referral.progress`, with a `kind`.** This follows the variant
  pattern of `referral.reward-earned`. It gives one renderer, one React component, one
  catalog entry and one copy resolver. The payload is a strict discriminated union, one
  shape per kind.
- **Dedup key:** `<referrer>|referral.progress|event:referral-progress:<referralId>:<kind>`.
  It is unique per (referral, kind). A replayed credit, a repaired qualification and a
  second sweep all converge on the first row.
- **Program values in the payload.** `FIRST_PAYMENT` carries `holdDays` and
  `CAP_REACHED` carries `annualCapMonths`. Both are read from `referral_program` when the
  email is enqueued, never from code (G7).
- **Plain-words bank reason.** The raw reason is an internal code
  (`COURTESY_REFUSED:NOT_MONTHLY`, `TRIAL_REJECTED:…`). `toPlainBankReason` maps it to a
  closed set and only that set travels in the payload:
  `ANNUAL_PLAN`, `SUBSCRIPTION_PAUSED`, `PERMANENT_GRANT`, `MANUAL_PAYMENT`,
  `NO_SUBSCRIPTION`, `TRIAL_NOT_EXTENDABLE` and `OTHER`. A courtesy refusal with no plain
  wording reads as `OTHER`.
- **Isolation.** Every enqueue goes through `enqueueReferralProgressMailIsolated`, which
  calls `runIsolatedReferralStep` with the new step name `PROGRESS_MAIL`. Inside a
  transaction it runs in a nested savepoint, so a failed enqueue rolls back only the
  email. The qualification, the bank or the `OVER_CAP` record still commit, and so do
  the payment and the signup. With the root client (signup) it gets its own transaction.
  A lost progress email is logged and not repaired, because it is a notice, not state.
- **CTA:** `${baseUrl}/${locale}/mi-cuenta/referidos/`, the same component layout as the
  reward email.

## Change to AC-17 (owner decision, 2026-12-16)

`referral.reward-earned` no longer has a banked version. It now announces only an
applied month (`COURTESY_MONTH`, `TRIAL_EXTENSION`). A banked month is announced by
`referral.progress` / `MONTH_BANKED`, which states why it was banked. When that month is
applied later, the `reward-earned` email goes out. Before this change, a month that was
banked and then applied never produced an "applied" email, because the banked version
had already used up the dedup key.

This is safe because the epic is not in production: no banked `reward-earned` row
exists in any live outbox. The renderer now refuses a `BANKED_MONTH` payload.
`REFERRAL_REWARD_EARNED_KINDS` is the shared vocabulary minus `BANKED_MONTH`, and the
`banked*` copy keys are removed.

## Security review: hostile referee names and signup flooding

The referee's first name is free text typed by an anonymous visitor at signup, and the
`SIGNED_UP` email reaches the referrer with no prior payment.

- **Names.** `resolveRefereeMailName` (in `mask-first-name.ts`) applies `maskFirstName`
  first. It then keeps the result only when it is made of `\p{L}` letters joined by single
  spaces, apostrophes (`'` or `’`) or hyphens, within 30 characters. Anything else reads
  as `ANONYMOUS_REFEREE` ("Una persona", "Someone", "Uma pessoa"). Every progress email
  and the reward email use it. As a second line, both renderer schemas
  (`ReferralRefereeNameSchema`) refuse a name outside that shape, so a bad row fails its
  attempt instead of being sent.
- **Flooding.** A referrer receives at most `REFERRAL_SIGNUP_MAIL_DAILY_LIMIT = 5`
  `SIGNED_UP` emails per rolling 24 hours. The count comes from the outbox: `template =
  referral.progress`, `payload->>'kind' = 'SIGNED_UP'`, and `created_at > now() - 24h`.
  A per-referrer advisory transaction lock serializes concurrent signups, so they cannot
  overshoot the limit. Over the limit the email is skipped silently (logged at info), and
  the referral itself is still attributed.
  - The limit is an anti-abuse bound on email volume, not a commercial value, so it lives
    in code.

## Implementation-level choices

- `ANONYMOUS_REFEREE` moved from `referral-reward-mail.ts` to `mask-first-name.ts`, next
  to the name rule.
- The cap email reads `annual_cap_months` at enqueue time, inside the same transaction
  that decided `OVER_CAP`.
- A referrer who is deleted or banned (`REFERRER_INACTIVE`) still gets no banked email.
  The existing `mail: false` path in the application is unchanged.

## Tests

- Unit tests:
  - `referral-progress-notice.test.ts`: the dedup key, plus `toPlainBankReason` for
    every reason.
  - `referee-mail-name.test.ts`: names that pass, and URL-like, digit, emoji,
    punctuation and email names that read as anonymous.
- Renderer tests in notifications cover the payload union, hostile names and a raw bank
  code being refused.
- The API copy test renders every kind in es, en and pt through the production sender,
  and every bank reason in every locale.
- Integration (`referral-progress-mail.test.ts`):
  - each trigger run twice gives one row;
  - the repair path sends it once;
  - a prior-subscriber void and a reward within the cap send nothing;
  - an enqueue that fails with a real database error does not fail the payment, the
    signup, the `OVER_CAP` record or the bank;
  - hostile names read as anonymous;
  - a sixth signup within 24 hours sends no email, but its referral is still attributed;
  - the window counts only the last 24 hours and only `SIGNED_UP` rows.
- The existing banked and engine integration tests were updated to the new behaviour.
  A durable bank now sends `MONTH_BANKED` and no reward email; a banked month applied
  later sends one banked email and then one reward email.
- Mutation checks: each core rule was broken in turn and a test failed:
  - the void guard;
  - the over-cap guard;
  - the isolation;
  - the signup trigger;
  - masking;
  - the repair trigger;
  - the hard-coded hold;
  - a dedup key without the kind;
  - the letters-only rule;
  - the off-by-one limit;
  - no 24-hour window;
  - no kind filter;
  - no limit at all;
  - a banked email on a transient reason;
  - a wrong reason mapping.
