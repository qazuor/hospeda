# Review Moderation

Guide to the review moderation system introduced in SPEC-166. Covers the state
model, the hybrid default policy, public-visibility rules, the admin API
surface, and the `@repo/content-moderation` integration.

---

## Overview

`accommodation_reviews`, `venue_reviews`, `experience_reviews` and `destination_reviews` carry a `moderationState`
column (`PENDING | APPROVED | REJECTED`) alongside the pre-existing
`lifecycleState` column (`ACTIVE | ARCHIVED`). The two axes are **independent**:
moderating a review does not alter its lifecycle state, and archiving a review
does not alter its moderation state.

**Public visibility rule** (enforced in service `_executeSearch`, `_executeCount`,
`listByAccommodation`, `listWithUser`):

```
visible = moderationState === 'APPROVED' AND lifecycleState === 'ACTIVE'
```

Any read path accessible to the public tier applies both filters as forced
overrides, making it impossible for a caller-supplied query param to surface
PENDING or REJECTED reviews.

---

## States

| State | Meaning | Set by |
|-------|---------|--------|
| `PENDING` | Awaiting human moderation; not publicly visible. | Service at creation time (default for destination reviews, or when the content filter holds the review: score >= 0.5 or the engine could not judge). |
| `APPROVED` | Passed moderation; publicly visible (if `lifecycleState = ACTIVE`). | Service at creation time (default for accommodation, venue and experience reviews with clean text), or by admin via `POST …/moderate`. |
| `REJECTED` | Failed moderation; not publicly visible. | Admin via `POST …/moderate`. |

The enum is defined in `packages/schemas/src/enums/moderation-status.enum.ts`
as `ModerationStatusEnum`.

---

## Hybrid Default Policy

The initial `moderationState` for a new review is resolved by
`resolveInitialModerationState` in
`packages/service-core/src/services/moderation/review-moderation.helpers.ts`.

Decision tree (applied in priority order):

1. **Content-moderation hit** (`moderationScore >= 0.5`) → `PENDING`, regardless
   of entity type or verification level.
2. **Verified reviewer** (`verificationLevel === 'verified'`) → `APPROVED`.
   Reserved for a future reservation system; no existing code sets `'verified'`
   in v1, so this branch is currently unreachable in practice.
3. **Entity-type default**:
   - `accommodation`, `venue`, `experience` → `APPROVED` (the single rule of the
     three listing verticals, HOS-3116: publish at creation, hold only what the
     filter flags). Venue and experience used to be born `PENDING` behind a
     human gate.
   - `destination` → `PENDING` (no transactional barrier; anyone can write one).

```ts
// Every review service calls this in its _beforeCreate hook.
const moderationState = resolveInitialModerationState({
  entityType: 'accommodation',  // or 'venue' | 'experience' | 'destination'
  verificationLevel: 'semi',    // or 'none' for destination
  moderationScore: contentModResult.score,
});
```

The constant `MODERATION_PENDING_THRESHOLD = 0.5` is also exported from the
same helpers file and used by both review services.

### Retroactive rows

Existing rows that were publicly visible before SPEC-166 landed were backfilled
to `moderationState = 'APPROVED'` in the same schema migration so they remain
visible without any additional admin action.

---

## Listing reviews: one rule for the three verticals (HOS-3116)

Reviews of accommodations, venues ("Comer y salir") and experiences follow the
same rule:

1. **Publish at creation.** The review is born `APPROVED` and is public at once.
2. **The content filter holds the exception.** `moderateText` (context `review`,
   DB-backed threshold) scores the title and content together. A score at or
   above the threshold, or an engine that could not judge (`degraded`), holds the
   review as `PENDING`. Accommodation does it in `AccommodationReviewService`;
   venue and experience through `resolveListingReviewInitialState`
   (`packages/service-core/src/services/listing/review-initial-moderation.ts`).
3. **An admin moderates afterwards.** Any review can be approved or rejected
   later; `REJECTED` hides it.
4. **The owner is told once, when the review becomes public.** The
   `LISTING_REVIEW_RECEIVED` email (rating and listing name, never the review
   text; link to that vertical's received-reviews panel; the owner's language)
   goes out at creation if the review was born `APPROVED`, or when an admin
   approves one the filter held. A `PENDING` or `REJECTED` review never notifies.

**Exactly once.** `notifyListingReviewPublished`
(`apps/api/src/lib/listing-review-notifications.ts`) sends only when it wins
`claimOwnerNotice`, one conditional write that moves `owner_notified_at` from
NULL to now for a live, `APPROVED`, `ACTIVE` review. A second approval, a
re-approval after a rejection, or two concurrent requests get nothing. Reviews
already `APPROVED` when the column was added were marked as notified, so nothing
is announced retroactively.

**Existing `PENDING` venue and experience reviews** were not mass-approved: they
follow the normal moderation queue.

**Public page.** Every review write (create, moderation decision, delete,
restore) purges the listing's cached public page after recomputing its rating:
accommodation through its `accommodation_review` revalidation, venue and
experience through `scheduleListingMediaRevalidation` in
`_recomputeListingRating`.

---

## Host-Trade Reviews: the asymmetric posture (HOS-376)

Provider reviews reuse the machinery above — same three states, same
`moderateText` gate, same `>= 0.5` threshold — but the two SIDES of the
conversation are moderated differently, and the asymmetry is deliberate.

| | Host's review | Provider's reply |
|---|---|---|
| Default state | `APPROVED` | `PENDING` |
| Published before a human reads it | Yes, unless flagged | **No, ever** |
| May be edited afterwards | Yes, and the edit is re-moderated | Yes, and the edit is re-moderated |

**Why the reply is held and the review is not.** The two are not symmetric
speech acts. A host's review is a customer describing a service they paid for
and can prove they received — the confirmed usage IS that proof, and it is why
no review can exist without one. A provider's reply is a business answering a
named customer in public, and the failure mode is not a bad review: it is a
provider who names the host, disputes their account of their own home, or
answers a complaint with a threat. That is worth a human read BEFORE it is
visible, and the cost — the provider waits — is paid by the party who chose to
speak second.

Holding the review too was considered and rejected: it would make the directory
useless during the wait, since a provider with no visible reviews is
indistinguishable from a provider nobody has used.

**A reply skips the `verified` short-circuit, and that is not an oversight.**
`resolveInitialModerationState` returns `PENDING` for `entityType ===
'hostTradeReply'` BEFORE it consults `verificationLevel`, so no amount of
verification can pre-approve one. For every other entity type, verifying the
author is evidence the review is real; for a reply it is evidence of nothing —
the risk is what a provider writes about the host's ADDRESS, and the most
verified provider is precisely the one who was standing at it. Letting
`verified` through here would be a fail-open on the one default that exists to
gate publication.

### What a host's edit does to a reply that already exists (AC-22)

The reply **survives**. Deleting the provider's words because the host changed
theirs would be worse than a stale answer, so the edit instead:

1. Re-moderates the review's new text (a rewritten review that trips the gate
   drops back to `PENDING`, losing its previous decision).
2. Seals `editedAt` on the review.
3. Sets `reviewEditedAfterReply = true` on the reply, leaving its content and
   its own moderation decision untouched.

That flag is what lets the directory say the reply answers an earlier version.
A provider cannot clear it — clearing it would erase the notice that their
answer no longer matches what it answered.

### Where these live

| Aspect | Location |
|--------|----------|
| Both services | `packages/service-core/src/services/hostTrade/host-trade-review.service.ts`, `host-trade-review-reply.service.ts` |
| Admin queues | `POST /api/v1/admin/host-trades/reviews/{id}/moderate`, `.../replies/{id}/moderate` |
| Permission | `HOST_TRADE_REVIEW_MODERATE` gates BOTH queues — one moderator handles both sides of a conversation |
| Aggregate coupling | A moderation decision re-aggregates the listing in the SAME transaction, unlike `AccommodationReviewService.moderateReview`, which recounts best-effort. A review moving out of `APPROVED` changes `reviewsCount`, `averageRating` and `benefitRespectedCount`, and those three are what the public card shows. |

---

## Accommodation Reviews: the host reply (HOS-2199)

A host answers a review of their accommodation from `/mi-cuenta/resenas-recibidas/`.
The reply lives in its own table, `accommodation_review_replies`, and reuses the
same three states and the `moderateText` gate, with a THIRD posture next to the
two above:

| | Host-trade reply | Accommodation host reply |
|---|---|---|
| Default state | `PENDING` | `APPROVED` |
| Published before a human reads it | No, ever | Yes, unless the filter flags it |
| Flagged by the filter | `PENDING` | `PENDING` (also when the engine is degraded) |
| Edit | Back to `PENDING` | Re-filtered, marked `editedAt`; an admin `REJECTED` stays `REJECTED` |

The reply is the right of response of someone who wrote nothing about a third
party's address, and the plan sells it (`respond_reviews`), so it is not held for
a human. The admin control is after the fact: `REJECTED` hides it.

Rules worth knowing before touching it:

- **One LIVE reply per review.** The unique index is partial
  (`WHERE deleted_at IS NULL`), so a soft-deleted reply frees the slot and the
  host can answer again. Deleted rows stay as history.
- **Authorization is two layers.** The routes run `resolveListingAccess`
  (`READ_OWN_COMMERCIAL`, step 6 key `respond_reviews`); the service then derives
  ownership from the accommodation row and answers 404 for everything else.
  Only a publicly visible review (`APPROVED`, `ACTIVE`, not deleted) is answerable.
- **The public page shows only `APPROVED` live replies**, through
  `getPublicRepliesByReviewIds`. `PENDING`, `REJECTED` and deleted replies are
  visible to their author only. The detail page stays session-blind: the reply
  comes inside the public reviews list.

| Aspect | Location |
|--------|----------|
| Service | `packages/service-core/src/services/accommodationReview/accommodationReviewReply.service.ts` |
| Host routes | `POST\|PATCH\|DELETE /api/v1/protected/accommodations/:accommodationId/reviews/:reviewId/reply` |
| Host list | `GET /api/v1/protected/users/me/received-reviews` (`?unanswered=true`) |
| Admin | `POST /api/v1/admin/accommodations/reviews/replies/:id/moderate` (`ACCOMMODATION_REVIEW_MODERATE`) |

---

## Content-Moderation Gate

At creation time both review services:

1. Concatenate `title` and `content` into a single string.
2. Call `await moderateText({ text, context: 'review' })` from
   `@repo/content-moderation`.
3. Feed `result.score` into `resolveInitialModerationState`.

If the score is `>= 0.5` (in v1: any blocklisted word or domain is present),
the initial state is forced to `PENDING` regardless of the per-entity default.

See `packages/content-moderation/README.md` for the full `moderateText` API,
score semantics, and environment variable reference.

---

## Permissions

| Permission | Enum value | What it gates |
|------------|-----------|---------------|
| `ACCOMMODATION_REVIEW_MODERATE` | `accommodation.review.moderate` | `moderateReview()` and `getPendingCount()` on `AccommodationReviewService`. Also gates the admin moderate route. |
| `DESTINATION_REVIEW_MODERATE` | `destination.review.moderate` | Same for `DestinationReviewService`. |

Both permissions are granted to `ADMIN` and `SUPER_ADMIN` roles in the seed.

The pending-count endpoint (`GET /api/v1/admin/moderation/reviews/pending-count`) uses
**OR semantics**: an actor with either permission gets a partial result. If an
actor lacks `ACCOMMODATION_REVIEW_MODERATE`, that count is `0` (not an error).
A 403 is returned only when the actor lacks **both** permissions.

The general moderation aggregation endpoint (`GET /api/v1/admin/moderation/pending-count`)
requires `ACCOMMODATION_MODERATION_CHANGE` (cross-entity permission, grants
access to any ADMIN/SUPER_ADMIN actor who can change moderation state).

---

## Admin API Surface

### Pending count (reviews only)

```
GET /api/v1/admin/moderation/reviews/pending-count
```

Returns the count of PENDING reviews broken down by type. Cached 60 seconds.

```json
{
  "count": 12,
  "byType": {
    "accommodationReviews": 8,
    "destinationReviews": 4
  }
}
```

Gate: base admin access (ADMIN or SUPER_ADMIN). Each service enforces its own
per-type permission; a denied service contributes `0`.

Source: `apps/api/src/routes/moderation/admin/reviews-pending-count.ts`

### Pending count (all content entities)

```
GET /api/v1/admin/moderation/pending-count
```

Returns the count of PENDING items across destinations, posts and events.
Accommodations are not counted: they have no moderation state (HOS-4157).
Requires `ACCOMMODATION_MODERATION_CHANGE`.

```json
{
  "total": 21,
  "byEntity": {
    "destinations": 15,
    "posts": 5,
    "events": 1
  }
}
```

Source: `apps/api/src/routes/moderation/admin/pending-count.ts`

### Moderate a review

```
POST /api/v1/admin/accommodations/reviews/:id/moderate
POST /api/v1/admin/destinations/reviews/:id/moderate
```

Applies a moderation decision to a single review.

**Request body** (`ReviewModerateInputSchema`):

```json
{
  "decision": "APPROVED",
  "reason": "Looks good."
}
```

| Field | Type | Notes |
|-------|------|-------|
| `decision` | `"APPROVED" \| "REJECTED"` | Required. `PENDING` is not a valid decision — it is the initial system-assigned state. |
| `reason` | `string` (max 1000 chars) | Trimmed. Optional to approve, required to reject (HOS-4138): a missing or blank one is a 400. The review-reply routes share the rule. |
| `expectedState` | `"PENDING" \| "APPROVED" \| "REJECTED"` | Optional. The state the caller saw. Every review route honors it, venues and experiences included: when the review is no longer in that state the decision answers 409 and nothing is written (HOS-4141, HOS-4137, HOS-4135, HOS-4139). Without it the last decision always applies, and repeating the current one still saves the new reason, moderator and date. |

**Response**: the full admin representation of the updated review.

Sets `moderationState`, `moderatedById`, `moderatedAt`, and optionally
`moderationReason`. Does **not** touch `lifecycleState`.

**Errors**:

| Status | Condition |
|--------|-----------|
| 400 | `decision` is not `APPROVED` or `REJECTED`, or a rejection carries no reason. |
| 403 | Actor lacks the required moderate permission. |
| 404 | Review not found. |
| 409 | With `expectedState`: someone else already resolved it (`error.reason = MODERATION_ALREADY_RESOLVED`, `error.details.currentState`). |

Permission required: `ACCOMMODATION_REVIEW_MODERATE` (accommodation) or
`DESTINATION_REVIEW_MODERATE` (destination).

Sources:

- `apps/api/src/routes/accommodation/reviews/admin/moderate.ts`
- `apps/api/src/routes/destination/reviews/admin/moderate.ts`

### Admin list filter by moderation state

Both admin review list endpoints accept a `moderationState` query parameter
(`PENDING | APPROVED | REJECTED`) to filter the queue directly:

```
GET /api/v1/admin/accommodations/reviews?moderationState=PENDING
GET /api/v1/admin/destinations/reviews?moderationState=PENDING
```

This filter is part of `AccommodationReviewAdminSearchSchema` and
`DestinationReviewAdminSearchSchema`. The admin list path does NOT force-override
`moderationState` the way the public search path does — admins need to query all
states to moderate them.

---

## Service-Core API

### `resolveInitialModerationState(input)`

```ts
import {
  resolveInitialModerationState,
  MODERATION_PENDING_THRESHOLD,
} from '@repo/service-core';
// or directly:
import {
  resolveInitialModerationState,
  MODERATION_PENDING_THRESHOLD,
} from 'packages/service-core/src/services/moderation/review-moderation.helpers';
```

| Input field | Type | Description |
|-------------|------|-------------|
| `entityType` | `'accommodation' \| 'venue' \| 'experience' \| 'destination'` | Determines the per-entity default when score is below threshold. |
| `verificationLevel` | `'semi' \| 'verified' \| 'none'` | `'verified'` always yields APPROVED (future reservation system slot). |
| `moderationScore` | `number` (0..1) | Score from `@repo/content-moderation/moderateText`. |

Returns `ModerationStatusEnum.PENDING` or `ModerationStatusEnum.APPROVED`.

### `AccommodationReviewService.moderateReview(input)`

```ts
const result = await service.moderateReview({
  id: reviewId,
  decision: ModerationStatusEnum.APPROVED,
  reason: 'Looks legitimate',
  actor,
});
```

Permission gate: `ACCOMMODATION_REVIEW_MODERATE`. Sets `moderationState`,
`moderatedById`, `moderatedAt`, `moderationReason`. Does not touch
`lifecycleState`.

### `AccommodationReviewService.getPendingCount(input)`

```ts
const result = await service.getPendingCount({ actor });
// result.data = { count: 8 }
```

Permission gate: `ACCOMMODATION_REVIEW_MODERATE`.

`DestinationReviewService` exposes the same two methods, gated on
`DESTINATION_REVIEW_MODERATE`.

---

## Deferred (v2)

The following items were explicitly out of scope in SPEC-166:

- **Reviewer notification on rejection** — no in-app notification when a review
  is rejected. Proposed for v2 to avoid coupling to `@repo/notifications`.
- **Re-submission after rejection** — `REJECTED` is terminal in v1. The
  reviewer may create a new review (they cannot edit and resubmit).
- **Appeal flow** — not implemented.

---

## Related Files

| File | Purpose |
|------|---------|
| `packages/content-moderation/README.md` | `@repo/content-moderation` public API, score semantics, env var reference. |
| `packages/content-moderation/src/types.ts` | `ModerationResult`, `ModerateTextInput`, `ModerateText` types; `moderateTextInputSchema`. |
| `packages/content-moderation/src/moderate-text.ts` | v1 stub engine implementation. |
| `packages/service-core/src/services/moderation/review-moderation.helpers.ts` | `resolveInitialModerationState`, `MODERATION_PENDING_THRESHOLD`. |
| `packages/service-core/src/services/moderation/moderation.aggregation.service.ts` | Cross-entity pending-count aggregation. |
| `packages/service-core/src/services/accommodationReview/accommodationReview.service.ts` | `moderateReview`, `getPendingCount`, `_beforeCreate` (content-mod gate), `_executeSearch` (APPROVED filter). |
| `packages/service-core/src/services/destinationReview/destinationReview.service.ts` | Same for destination reviews. |
| `packages/schemas/src/enums/moderation-status.enum.ts` | `ModerationStatusEnum` (PENDING/APPROVED/REJECTED). |
| `packages/schemas/src/common/moderation.schema.ts` | `ReviewModerateInputSchema`, `ReviewPendingCountSchema`, `ModerationPendingCountSchema`. |
| `apps/api/src/routes/moderation/admin/reviews-pending-count.ts` | `GET /admin/moderation/reviews/pending-count` — OR-permission gate. |
| `apps/api/src/routes/moderation/admin/pending-count.ts` | `GET /admin/moderation/pending-count` — cross-entity count. |
| `apps/api/src/routes/accommodation/reviews/admin/moderate.ts` | `POST /admin/accommodations/reviews/:id/moderate`. |
| `apps/api/src/routes/destination/reviews/admin/moderate.ts` | `POST /admin/destinations/reviews/:id/moderate`. |
