# Addendum HOS-3105: resolving a stuck referral reward

Child of HOS-3054. It adds two operator actions for a reward marked
`STUCK_IN_FLIGHT` (the "needs review" badge): **mark applied** and **retry**.
Until now, the only exit was voiding the reward, and a void frees a slot of the
annual cap.

## Routes

| Route | Effect |
|---|---|
| `POST /api/v1/admin/billing/referrals/rewards/{id}/mark-applied` | The reward becomes `APPLIED` |
| `POST /api/v1/admin/billing/referrals/rewards/{id}/retry` | The claim is cleared and the reward stays `PENDING_APPLICATION` |

- Both routes need `BILLING_MANAGE_REFERRALS`, at the route and again in the
  service.
- Both take the body `{ reason }`, which is required: trimmed, 1 to 500
  characters, no other key.
- Both answer `{ rewardId, referralId, status, kind, resolvedAt, resolvedBy }`.

Errors follow the contract order, 401 → 403 → 400 → 404 → 409:

| Status | Reason | When |
|---|---|---|
| 404 | `REFERRAL_REWARD_NOT_FOUND` | No reward has that id |
| 409 | `REFERRAL_REWARD_IN_FLIGHT` | The in-flight claim is still fresh: a sweep may be calling the provider |
| 409 | `REFERRAL_REWARD_NOT_STUCK` | The reward is not `PENDING_APPLICATION`, or its marker is not `STUCK_IN_FLIGHT:`. A stale `IN_FLIGHT:` claim also answers this, because the sweep settles it on its own |
| 409 | `REFERRAL_REWARD_RETRY_UNSAFE` | Retry only: the provider effect is unknown. The message points to "mark applied" |
| 409 | `REFERRAL_REWARD_CLAIM_UNREADABLE` | The stuck body does not parse as a claim. The only exit left is a void |

## Concurrency

Both actions follow the engine's write contract:

1. The reward's `referral_id` is read without a lock. It never changes, so this
   read only tells which referral to lock.
2. The `referral` row is locked, then the `referral_reward` row, both
   `FOR NO KEY UPDATE`. That is the order the sweep and the admin void use.
3. Every decision is taken from the rows read under those locks.
4. The write is conditional on `status = 'PENDING_APPLICATION'` and on
   `last_refusal_reason` equal to the marker read under the lock.

Neither action calls the provider, so no lock is ever held across an HTTP call.

A sweep that refreshes the claim between the action's first read and its locks
wins: the action reads the fresh claim under the lock and answers
`REFERRAL_REWARD_IN_FLIGHT`. The integration race test covers this.

## Mark applied

The action reuses the engine's confirmation, `confirmReferralAttempt`, with an
outcome built from the stuck claim (`planStuckRewardApplied`). The engine's own
write therefore sets:

- the kind,
- `status = APPLIED` and `applied_at`,
- `last_refusal_reason = NULL`,
- the courtesy grant link or the trial id,
- the `referral.reward-earned` mail.

The mail goes through its existing dedup key, so a mail already sent (for
example, the banked variant) is not sent again.

An `APPLIED` reward keeps counting toward the cap. The cap counts every status
except `VOIDED` and `OVER_CAP`, so nothing else has to change.

How the claim maps to the outcome:

- **Courtesy claim.** The link is chosen in this order:
  1. the grant with reason `referral:<id>`, when the S9 committed;
  2. otherwise, the grant the claim recorded as live, which is the S34
     extension target;
  3. otherwise, no link.

  `resumeOn` in the mail is that grant's `ends_at`, and the mail omits it when
  there is no grant.
- **Trial claim.** The outcome is a `TRIAL_EXTENSION` of `months × 30` days,
  linked to the trial of the recorded vertical.

**Engine change.** `ReferralRewardAttemptOutcome.APPLY_COURTESY` now accepts
`courtesyGrantId: null` and `endsAt: null`. The case is real: a fenced S9 can
pause MercadoPago with no grant row written, and the operator still verified
the month. The engine itself always passes values, and the confirmation only
adds `resumeOn` to the mail when `endsAt` is known.

## Retry: the double-application rule

Retry clears `last_refusal_reason` and `last_attempt_at`. Clearing
`last_attempt_at` puts the reward first in the retry rotation (`NULLS FIRST`).
The next sweep then picks a target from scratch.

Because of that, a retry is allowed only when the current state proves that the
dead call applied nothing (`decideStuckRewardRetry`):

| Stuck claim | Retry |
|---|---|
| Unreadable | Refused, `REFERRAL_REWARD_CLAIM_UNREADABLE` |
| Trial | Refused, `REFERRAL_REWARD_RETRY_UNSAFE`. The engine never sticks a trial claim, because it replays one with the same redemption key. Clearing a trial claim would let the sweep put a courtesy on top of an extension that may have landed |
| Courtesy, S34 (a live grant at claim time) | Always refused, `RETRY_UNSAFE`, as in the engine. The extension carries no key of ours, so nothing proves it did not apply |
| Courtesy, S9 | Allowed only if the engine's `resolveStaleCourtesyClaim` answers `RETRY_SAME_TARGET` today (no grant of this referral, no open pause on the subscription), **and** no courtesy grant was created on that subscription at or after the reward's `created_at`. Otherwise refused, `RETRY_UNSAFE` |

**Why the extra grant check.** The engine applies its rule 30 minutes after the
claim. An operator may act days later, when a pause that was open has already
ended. An S34 extension the call may have switched to touches no provider and
leaves no key of ours. The only trace it can leave is a grant that appeared
after the claim, which is necessarily after the reward was created. With no
such grant, the call can only have been S9, and an S9 that committed writes our
grant.

**Residual risk.** This is the same risk the engine already accepts. A fenced
S9 that MercadoPago paused after the deadline writes no grant row. It only
opens a `TRANSICION_NO_DECLARADA` reconciliation mark on the subscription. The
engine's own `LOST_RACE` path then banks the month and lets the next sweep
re-pick a target freely. Retry relies on that same safety net.

When a retry is refused, the operator checks MercadoPago, then uses "mark
applied" if the benefit landed, or voids the reward.

## History

Each action writes a `BILLING_MUTATION` audit entry, the same mechanism as the
admin void. The entry holds:

- the operator (`actorId`);
- `resourceType: 'referral_reward'` and the reward id;
- the metadata `{ operation, note: <reason>, referralId, previousClaim, status, courtesyGrantId }`.

`previousClaim` keeps the stuck marker that the action erased from the row.

## Admin UI

- In the billing referrals feature, a row whose reward is `PENDING_APPLICATION`
  and `needsReview` shows **Mark applied** and **Retry** next to **Void
  reward**.
- Each button opens `ReferralStuckRewardDialog`: TanStack Form, shadcn
  `Dialog`/`Textarea`, and a required reason validated with
  `AdminReferralRewardResolveRequestSchema`.
- Typed rejections are shown through the existing `referralRejectionLabel`.
- New i18n keys, in es, en and pt:
  - `admin-billing.referrals.markApplied.*`
  - `admin-billing.referrals.retryReward.*`
  - `admin-billing.referrals.stuckReward.reasonRequired`
  - four toasts
  - three rejection labels
- The `needsReview.hint` text now names the new actions.

## Files

- **Pure decisions:** `packages/service-core/src/services/billing/referral/referral-stuck-decisions.ts`
- **Service:** `referral-stuck-resolution.service.ts`, kept out of
  `referral-admin.service.ts` to stay under 500 lines.
- **Routes:** `apps/api/src/routes/billing-referral/admin/stuck.ts`
