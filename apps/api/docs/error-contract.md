# API error contract

What the API answers when a request cannot be served, and in what order it
decides. Written after the August 2026 production smoke, where five separate
findings turned out to be one route or one formatter drifting off this order.

Companion to [`route-architecture.md`](./route-architecture.md), which covers
the three tiers themselves.

## The order is the contract

```
0. transport headers     → 400   (content-type → accept → required headers)
1. authentication        → 401
2. account state         → 403 EMAIL_NOT_VERIFIED
3. route permission      → 403
4. input shape           → 400   (params → query → body)
5. existence / ownership → 404
6. business rules        → 409 / 422 / 403-gate
```

**No step may touch the database with a value an earlier step did not
validate.**

That single sentence is the whole of H-68: ownership ran at step 4 while shape
validation sat at step 3, so `GET /protected/events/abc` handed `abc` to
Postgres, the `uuid` cast failed, and 19 protected routes answered
`500 INTERNAL_ERROR`. Nobody had to type `abc` — a client building a URL from an
empty variable requests `/protected/events/undefined` and gets the same.

The order also decides H-165: a permission check that runs before the session
check answers 403 to someone the server never identified.

### Step 0 — the transport-header gate runs before authentication (HOS-2805)

`validationMiddleware` (`src/middlewares/validation.ts`) is mounted globally in
`src/utils/create-app.ts`, ahead of `authMiddleware` and `actorMiddleware`. On
every route outside its exempt paths it answers 400 before any identity check:

- a disallowed `content-type` → `INVALID_CONTENT_TYPE`
- an `accept` with neither `application/json`, `*/*` nor `text/event-stream` →
  `INVALID_ACCEPT_HEADER`
- a missing required header such as `user-agent` → `MISSING_REQUIRED_HEADER`

So a guest who POSTs `text/plain` to an admin route gets 400, not 401. This is
deliberate, and it does not break R2: the gate judges how the request is framed,
never who sends it or which resource it names. It runs no query, and its answer
is the same for every id, so it confirms nothing. Owner decision, 2026-12-10:
keep the order and document it, rather than move the gate after auth.
`test/routes/http-contract.table.test.ts` pins it
(`destination-admin-create-wrong-content-type-*`).

## The table

| Situation | Status | `error.code` |
|---|---|---|
| No session, protected or admin tier | **401** | `UNAUTHORIZED` |
| Signed in, email not verified, operation outside the closed list | **403** | `EMAIL_NOT_VERIFIED` |
| Signed in, lacks the declared permission | **403** | `FORBIDDEN` |
| Malformed param, query or body (non-UUID id included) | **400** | `VALIDATION_ERROR` |
| Invalid venue business lines | **400** | `VALIDATION_ERROR` (`details.field = businessLines`, `details.reason` is `EMPTY`, `DUPLICATE`, `NOT_IN_VERTICAL`, `NOT_ALLOWED_FOR_TYPE`, `MAX_EXCEEDED` or `EXCLUDED_PAIR`) |
| Create body touches a section the resulting business lines do not offer (`details.reason = SECTION_ABSENT`) | **400** | `VALIDATION_ERROR` |
| Reserved listing slug (`details.field = slug`, `details.reason = RESERVED`) | **400** | `VALIDATION_ERROR` |
| Venue agenda over 30 non-past entries (`PUT /protected/venues/:id/events`, HOS-3195): rich shape, `details[0] = { field: 'events', messageKey: 'zodError.venue.events.max', params: { max: 30 } }` | **400** | `VALIDATION_ERROR` |
| Owner promotion date with a year of more than 4 digits (HOS-3195; `zodError.ownerPromotion.validFrom.invalidYear` / `validUntil.invalidYear`) | **400** | `VALIDATION_ERROR` |
| New experience departure dated on a day before today in Argentina (`POST /protected/experiences/:id/departures`, HOS-3195; `zodError.experience.departure.startsAt.past`) | **400** | `VALIDATION_ERROR` |
| Venue reservation request outside the rules (HOS-2275; `details.reason` is `KIND_NOT_ALLOWED_FOR_BUSINESS_LINE`, `OUTSIDE_BOOKING_WINDOW`, `PARTY_SIZE_EXCEEDS_CAPACITY`, `OUTSIDE_OPENING_HOURS` or, for a named group (HOS-2277), `GROUPS_NOT_ALLOWED`; a group of fewer than two people or a bad group name carries no reason) | **400** | `VALIDATION_ERROR` |
| Venue reservation business refusal (HOS-2275, `POST /protected/venue-reservations`, `POST /protected/venues/:id/reservations/:rid/*`, `POST /protected/me/venue-reservations/:id/cancel`; `details.reason` is `NO_AVAILABILITY`, `DUPLICATE_REQUEST`, `PENDING_LIMIT_REACHED`, `RESERVATIONS_DISABLED`, `INVALID_TRANSITION`, `TOO_LATE_TO_CANCEL` or, for `check-in` before the reservation day in Argentina time (HOS-3194), `TOO_EARLY_TO_MARK`; HOS-2277 adds `GROUP_FULL` and `ALREADY_MEMBER` on `POST /protected/venue-group-invites/:token/join`, `TOO_LATE_TO_CANCEL` on `POST /protected/me/venue-group-memberships/:id/leave`, and HOS-2278 `BIRTHDAY_NOT_AVAILABLE`, `BIRTHDAY_MIN_PARTY` and `BIRTHDAY_DAY_NOT_VALID` on the request). A request for a group or a birthday on an owner whose plan lacks `venue_group_reservations` answers the same `RESERVATIONS_DISABLED` a paused venue does, so the tourist never learns the plan. Step 6: a reservation, membership or venue that is not the caller's answers 404 first. An unknown, malformed, closed or finished group invite, and a group that is not confirmed, ALL answer one identical 404 (`GET /public/venue-group-invites/:token` and the join); `GROUP_CLOSED` is not used. Since HOS-3195 `error.code` is the reason itself (`RESERVATIONS_DISABLED`, `NO_AVAILABILITY`, `PENDING_LIMIT_REACHED`, `INVALID_TRANSITION`, `TOO_LATE_TO_CANCEL`, `TOO_EARLY_TO_MARK`, `GROUP_FULL`, `BIRTHDAY_*`), with `error.reason` and `details.reason` unchanged. Only `DUPLICATE_REQUEST` and `ALREADY_MEMBER`, which really mean "already exists", keep `ALREADY_EXISTS`. The rename is applied at the transport by `resolveServiceErrorOverride` (`apps/api/src/utils/http-error-codes.ts`); the service still throws `ALREADY_EXISTS` | **409** | the reason (see left), or `ALREADY_EXISTS` for `DUPLICATE_REQUEST` / `ALREADY_MEMBER` |
| Purge of a venue that still holds `CONFIRMED` reservations (HOS-2275, owner and support purge; `details.reason = HAS_CONFIRMED_RESERVATIONS`): the owner cancels them first, which mails each guest | **409** | `HAS_CONFIRMED_RESERVATIONS` (HOS-3195) |
| Review dimension vote for an absent bound section (`details.field = rating.<id>`) | **400** | `VALIDATION_ERROR` (`DIMENSION_NOT_APPLICABLE`) |
| Resource does not exist | **404** | `NOT_FOUND` |
| Resource exists but belongs to somebody else | **404** | `NOT_FOUND` |
| Well-formed but unprocessable | **422** | `VALIDATION_ERROR` |
| Provisioning retry on a lead that is not a `service_provider` (`POST /admin/alliance/leads/:id/provision`, `details.reason = NOT_A_SERVICE_PROVIDER`) | **422** | `VALIDATION_ERROR` |
| Price alert requested for an accommodation with no price («Precio a consultar», HOS-2671) | **422** | `PRICE_ALERT_NO_PRICE` |
| Card signup refused by the payment provider (S1, `POST /protected/billing/subscriptions`; HOS-2728): `reason: PROVIDER_REJECTED`, `details.cause` is `PAYER_EMAIL_NOT_ACCEPTED` (RP21 with test credentials, RP22 `User bad request` with production ones) or `PAYER_SITE_MISMATCH` (RP23, HOS-3021) only for a measured refusal, else `CREATION_FAILED` | **422** | `VALIDATION_ERROR` |
| State conflict | **409** | `ALREADY_EXISTS` |
| Moderation already resolved (`POST /admin/destinations/reviews/:id/moderate` HOS-4141, `POST /admin/accommodations/reviews/:id/moderate` HOS-4137, `PATCH /admin/{accommodations,venues,experiences}/:id/videos/:assetId/moderation` HOS-4143): the body carries `expectedState` and the item is no longer in that state, or already is in the decided one. `error.reason = MODERATION_ALREADY_RESOLVED`, public `error.details.currentState`. Nothing is written, recalculated, revalidated or notified. Without `expectedState` this never happens | **409** | `ALREADY_EXISTS` |
| Venue guest list refusal (HOS-3195): `LIST_FULL`, `LIST_CLOSED`, `INVALID_TRANSITION`, `CANCEL_WINDOW_CLOSED`, `EVENT_HAS_ACTIVE_ENTRIES`; `error.reason` is the same identifier. `ALREADY_REGISTERED` keeps `ALREADY_EXISTS` | **409** | the reason itself |
| Provisioning retry on a lead that is not `approved` (`details.reason = LEAD_NOT_APPROVED`) | **409** | `ALREADY_EXISTS` |
| New self-service paid signups paused (S1 checkout; first publish that would start a trial: reason FIRST_PUBLISH_PAUSED) | **409** | `NEW_PAID_SIGNUPS_FROZEN` |
| Addon purchases paused (A1) | **409** | `ADDON_PURCHASES_FROZEN` |
| Venue event guest list (HOS-2274): sign-up refused. Top-level `error.reason` is `LIST_FULL` (capacity counts people, per date), `LIST_CLOSED` (closed by hand, by the closing hour or the event is switched off), `ALREADY_REGISTERED` (one live entry per user and date), `CANCEL_WINDOW_CLOSED` (the guest cancels up to 2 h before the start) `INVALID_TRANSITION` (mark or cancel from a state that does not allow it) or `TOO_EARLY_TO_MARK` (`check_in` before the event day in Argentina time, HOS-3194) | **409** | the reason itself, except `ALREADY_REGISTERED`, which keeps `ALREADY_EXISTS` (HOS-3195) |
| Venue event guest list (HOS-2274): an agenda save that would delete an event with a live entry on a date still to come (`PUT /protected/venues/:id/events`); the venue closes the list first (`DELETE .../events/:eventId/guest-list`), which cancels and emails the guests. `error.reason = EVENT_HAS_ACTIVE_ENTRIES` | **409** | `EVENT_HAS_ACTIVE_ENTRIES` (HOS-3195) |
| Venue event guest list (HOS-2274): a venue, event or entry that is not the caller's (owner routes and `POST /protected/me/guest-list-entries/:id/cancel`) | **404** | `NOT_FOUND` |
| Experience guide team (HOS-1040): technical cap of 50 guides per owner (not a catalog limit), `POST /protected/experience-guides`; `error.details` is `{ limit }`. A guide of somebody else, on any `experience-guides` route or as `guideId` of a departure, answers 404 | **403** | `LIMIT_REACHED` |
| Repeating a cancelled experience departure (HOS-1040, `POST /protected/experiences/:experienceId/departures/:departureId/repeat`); `error.reason` is `DEPARTURE_CANCELLED` | **400** | `VALIDATION_ERROR` |
| Departure reservation refused (HOS-1040, `/protected/experience-departure-reservations`, `/me/…/cancel` and `/protected/experiences/{experienceId}/reservations/…`); `error.reason` is `NO_AVAILABILITY`, `RESERVATIONS_DISABLED`, `DUPLICATE_REQUEST`, `PENDING_LIMIT_REACHED`, `INVALID_TRANSITION` or `TOO_LATE_TO_CANCEL`. A reservation, departure or experience of somebody else is **404** | **409** | `ALREADY_EXISTS` |
| Requesting seats less than 2 hours before the departure (HOS-1040); `error.reason` is `OUTSIDE_BOOKING_WINDOW` | **400** | `VALIDATION_ERROR` |
| Cancelling, rescheduling or changing the capacity of a departure that already started (owner, act-as and admin paths), or the owner cancelling one of its reservations (`DEPARTURE_STARTED`; deleting it stays allowed) (HOS-1040) | **409** | `DEPARTURE_STARTED` (the service throws `ALREADY_EXISTS`) |
| Editing a departure's capacity below its confirmed seats (`CAPACITY_BELOW_CONFIRMED`, `details.confirmed`), deleting a departure with live reservations (`HAS_ACTIVE_RESERVATIONS`), or purging an experience with confirmed future ones (`HAS_CONFIRMED_RESERVATIONS`) (HOS-1040) | **409** | `ALREADY_EXISTS` |
| Venue notifications (HOS-2266): `PUT /protected/venues/:id/follow` or `PUT .../events/:eventId/subscription` on a venue whose owner plan lacks `venue_event_notifications` (the gate is read on follow and subscribe only, never on unfollow, unsubscribe or reads, and fails closed). `error.reason` and `error.details.reason` are both `NOTIFICATIONS_NOT_AVAILABLE`; the owner following their own venue answers the same status with `details.reason = OWNER_CANNOT_FOLLOW` | **422** | `VALIDATION_ERROR` |
| Venue notifications (HOS-3207): `PUT /protected/venues/:id/events/:eventId/subscription` ("Avisame") on a ONE-OFF event whose reminder could not be sent any more (a weekly event never answers it: the reminder rolls to the following occurrence): the send instant already passed, or less than 2 h remain to the start (the rule is `canReminderStillBeSent` in `@repo/utils`, the same the reminder job applies). `error.code`, `error.reason` and `error.details.reason` are all `REMINDER_TOO_LATE` (HOS-3195 rename at the transport). Read after the 404s, the owner check and the plan gate (a venue without notifications still answers 422 `NOTIFICATIONS_NOT_AVAILABLE`) | **409** | `REMINDER_TOO_LATE` |
| Venue event suspension (HOS-2269, `POST /protected/venues/:id/events/:eventId/suspend` and `/resume`): the event is not one of that venue's (the venue is the caller's, the event id is another venue's or unknown). Step 4, before any business rule | **404** | `NOT_FOUND` |
| Venue event suspension (HOS-2269): `suspend` on a date that is already suspended (`error.reason = ALREADY_SUSPENDED`), `resume` on an event that is not suspended or whose suspension already passed (`error.reason = NOT_SUSPENDED`) | **409** | `ALREADY_EXISTS` |
| Venue event suspension (HOS-2269): `suspend` on a `once` event with no upcoming date (`error.reason` and `error.details.reason` are both `NO_NEXT_OCCURRENCE`). The route answers the 422 itself, like the venue notification routes | **422** | `VALIDATION_ERROR` |
| Venue notifications (HOS-2266): per-user technical cap of 100 follows or 200 event subscriptions (not a catalog limit). `error.reason` is `VENUE_FOLLOWS_CAP_REACHED` or `VENUE_EVENT_SUBSCRIPTIONS_CAP_REACHED`, public `error.details` `{ limitKey, currentCount, maxAllowed }` | **403** | `LIMIT_REACHED` |
| Venue notifications (HOS-2266): a venue that is missing or not published, an event that is not an active upcoming event of that venue, and `GET /protected/venues/:id/followers/summary` on a venue that is not the caller's (never 403) | **404** | `NOT_FOUND` |
| Venue notifications (HOS-2266): `GET /protected/venues/:id/followers/summary` by the owner whose plan lacks `venue_event_notifications` (fails closed). The body is only `{ followers, eventSubscribers }` | **403** | `ENTITLEMENT_REQUIRED` |
| Deleting a provider trade category that live providers still use, or a catalog group that still has categories (HOS-919; deactivate instead) | **409** | `CATEGORY_IN_USE` |
| Deleting an uploaded file by its public id (`DELETE /protected/media/delete-entity`, `DELETE /admin/media`) while a photo still shows it; the file stays, and the ownership 404 is decided first | **409** | `CONFLICT` with `error.reason = MEDIA_IN_USE` |
| Deactivating or soft-deleting a partner type that non-deleted partners still use (HOS-2336; reassign them first) | **409** | `PARTNER_TYPE_IN_USE` (`details.count` is public) |
| Plan change while the next charge date is still being confirmed | **409** | `CONFLICT`, `error.details.reason: CYCLE_END_PENDING` |
| Admin trial reopen (`POST /admin/trials/reopen`, T9, HOS-2966) on a trial that is not `TRIAL_EXPIRED` | **409** | `CONFLICT`, `error.details.reason: TRIAL_NOT_EXPIRED`; `error.details.status` is the trial's current status |
| Provider watch (HOS-1512): the provider account is not the one the owner confirmed; accepting a shape from a run that is not completed or does not hold the measurement | **409** | `ALREADY_EXISTS` |
| Provider watch (HOS-1512): accepting a shape from a run of another account, or an unknown run | **404** | `NOT_FOUND` |
| Exclusive manual cron trigger is already running | **409** | `CONFLICT`; public `error.details.holderRunId` is the active run ID or `null` |
| Direct email to a group (`POST /admin/direct-emails/group`, HOS-3829), nothing is sent: `error.reason` is `DIRECT_EMAIL_AUDIENCE_CHANGED` (the count or the people changed since the preview; public `error.details`, see R4), `DIRECT_EMAIL_GROUP_IN_PROGRESS` (another group send is still going out) or `DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT` (that key created a send with other content, by another admin or to typed addresses). The same key with the same content is not a refusal: it answers 200 with the stored send, where a new one answers 201 | **409** | `ALREADY_EXISTS` |
| Direct email to a group nobody can be written to, or of more than 2000 people (HOS-3829; `error.reason` is `DIRECT_EMAIL_GROUP_EMPTY` or `DIRECT_EMAIL_GROUP_TOO_LARGE`) | **422** | `VALIDATION_ERROR` |
| Integrations backfill (HOS-2780): a real run is already going on in this API process | **409** | `CONFLICT`; public `error.details.holderRunId` is the running backfill's ID |
| Integrations backfill (HOS-2780): an admin dry run over more than 20,000 source rows (it runs inside the request) | **422** | `VALIDATION_ERROR`; `error.reason = INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE`, public `error.details` `{ sourceRows, maxSourceRows, command }` names the `pnpm integrations:backfill --client=<slug> --dry-run` to run instead |
| Plan or limit gate | **403** | `ENTITLEMENT_REQUIRED` / `LIMIT_REACHED` |
| Agreement link token dead (public `POST /api/v1/public/billing/agreement-links/resolve` and `/authorize`, HOS-2211): unknown token | **404** | `NOT_FOUND` |
| Agreement link token dead: revoked, expired, used, or the version/agreement no longer `OFFERED`; `error.reason: 'AGREEMENT_LINK_NO_LONGER_VALID'`, `details.cause` is `REPLACED`, `REVOKED`, `VERSION_CLOSED`, `USED` or `EXPIRED` (public) | **410** | `GONE` |
| Agreement refusal on the admin/protected tiers (HOS-2211): `AGREEMENT_ALREADY_OFFERED` / `_ALREADY_LIVE` (`details.existingAgreementId`), `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION` / `_HAS_PERMANENT_GRANT` (`details.blocking`), `AGREEMENT_PREVIOUS_NOT_ENDED` (`details.previousAgreementId`), `AGREEMENT_CUSTOMER_EXISTS` (`details.userId`), `AGREEMENT_CHILD_ACT_ON_PAYER` (`details.payerSubscriptionId`), `AGREEMENT_END_MODE_NOT_AVAILABLE` (`details.allowedModes`), `AGREEMENT_VERSION_NOT_OFFERED` (`details.offeredVersionId`), `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` (`details.providerAmountMinor`) | **409** | `ALREADY_EXISTS` |
| Agreement refusal answered as a business rule (HOS-2211): `AGREEMENT_PROVIDER_REJECTED_AMOUNT` (`details.versionId`), `AGREEMENT_TOURIST_VIP_REDUNDANT` (`details.inheritingSubscriptionId`), `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE` (`details.addonVersionId`, `details.why`) | **422** | `VALIDATION_ERROR` |
| Agreement authorize (HOS-3363, `POST /protected/billing/agreements/:agreementId/authorize`): `PAYER_EMAIL_REQUIRED` (no email and no pending checkout), `AGREEMENT_AMOUNT_OUT_OF_RANGE`, `AGREEMENT_TOURIST_VIP_REDUNDANT`. Provider refusals answer like the card signup | **422** | `VALIDATION_ERROR` |
| Agreement refusal on the public link tier (HOS-2211, AC-4.12): every `AgreementAuthorizeBlockReasonSchema` value except the freeze collapses into ONE 409 `AGREEMENT_NOT_AVAILABLE` with no `details` (the real reason stays in the log and in the protected/admin tiers, so the link holder learns nothing about the customer's other billing); `NEW_PAID_SIGNUPS_FROZEN` keeps its own answer and copy | **409** | `ALREADY_EXISTS` |
| Agreement refusal without public detail (HOS-2211, admin/protected/link tiers): `AGREEMENT_NOT_LIVE`, `AGREEMENT_NOT_CARD`, `AGREEMENT_NO_PAYER`, `AGREEMENT_PAYER_NOT_ACTIVE`, `AGREEMENT_PAYER_STATE_UNSUPPORTED`, `AGREEMENT_PAYER_AUTHORIZING`, `AGREEMENT_VERSION_NOT_APPLYING`, `AGREEMENT_VERSION_ALREADY_APPLIED`, `AGREEMENT_VERSION_CHANGE_IN_PROGRESS`, `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`, `AGREEMENT_COURTESY_NOT_AVAILABLE`, `AGREEMENT_PAUSE_NOT_AVAILABLE`, `AGREEMENT_ADDONS_NOT_AVAILABLE`, `AGREEMENT_MANAGED`, `AGREEMENT_LINK_CONCURRENT_ISSUE` | **409** | `ALREADY_EXISTS` |
| Agreement terms refusal (HOS-2211, `POST /` and `POST /:id/versions`): `AGREEMENT_NO_LINES`, `AGREEMENT_LINE_NOT_PRIVATE`, `AGREEMENT_LINE_NOT_CURRENT`, `AGREEMENT_AMOUNT_OUT_OF_RANGE` and `AGREEMENT_GRACE_NOT_BELOW_CYCLE` (both CARD only), `AGREEMENT_CUSTOMER_UNAVAILABLE`, `AGREEMENT_VERSION_NO_CHANGE` | **422** | `VALIDATION_ERROR` |
| Account claim reject refused because the account has an agreement `OFFERED`/`ACTIVE`/`ENDED` (HOS-3347, AC-18.6): `error.reason = 'ACCOUNT_HAS_AGREEMENT'`; the account and its agreement stay and the claim link stays usable | **409** | `ALREADY_EXISTS` |
| Server fault | **5xx** | `INTERNAL_ERROR` |

ACC:25 Partner presence emptying uses these typed rejections: missing Partner → 404 `NOT_FOUND`; forbidden actor → 403 `FORBIDDEN`; already empty or changed presence → 409 `ALREADY_EXISTS`; missing remote provider or failed remote deletion → 503 `SERVICE_UNAVAILABLE`.

### Step 2 — inside a customer's account (HOS-354)

When an operator is inside a customer's account, the central guard
(`apps/api/src/middlewares/act-as-guard.ts`) runs right after the actor exists and
answers before any permission, shape or existence check:

| Situation | Status | `error.code` |
|---|---|---|
| The route is `DENY` or declares nothing; any `/api/v1/admin/*` route; any `/api/auth/*` route other than `get-session` and `sign-out` | **403** | `FORBIDDEN`, `error.reason = ACT_AS_FORBIDDEN` |
| The route is `CONFIRM` and the request lacks `X-Act-As-Confirm: true` | **409** | `CONFLICT`, `error.reason = ACT_AS_CONFIRMATION_REQUIRED` |

Entering, `POST /protected/account-access/sessions`, answers one identical **404** for an account that
does not exist, a deleted or banned one, a staff account without `ACCOUNT_ACT_AS_MANAGE`, the caller's
own and one without a live access. `POST /protected/account-access/requests` always answers 200. A
manager who approves or assigns gets **409** `ALREADY_EXISTS` with `error.reason`: `ACCOUNT_NOT_FOUND`,
`ACCOUNT_IS_OWN`, `ACCOUNT_IS_STAFF`, `OPERATOR_NOT_FOUND` or `OPERATOR_WITHOUT_PERMISSION`. A stay that
ended turns the request into a guest's: 401 on a protected route.

Every protected write declares `actAs` (`ALLOW`, `CONFIRM` or `DENY`);
`test/static-guards/act-as-declaration.guard.test.ts` names the ones that do not.

### Step 2 — the person's state

After authentication and before route permissions, an account with an unverified
email receives `EMAIL_NOT_VERIFIED` for operations outside the closed list. The
response is identical whether the account holds the permission or not, so it
cannot be used to probe permissions. The allowed operations are `VERIFY_EMAIL`,
`CHANGE_EMAIL` (except with a Partner link), `READ_OWN`, `EXPORT`,
`REACTIVATE_LISTING`, `DELETE_LISTING`, `REGULARIZE_CHARGE`, and `CLOSE_ACCOUNT`.
They are declared by `emailUnverifiedOperation` on `createProtectedRoute` and `createProtectedListRoute`. For `CHANGE_EMAIL`, the Partner link is read through `PartnerService.getOwn`; a failed lookup returns 503.
For an unverified account, an operation on the list runs without the staff permissions in `UNVERIFIED_STAFF_BYPASS_PERMISSIONS` (`apps/api/src/middlewares/step2-staff-bypass.ts`), so a foreign resource answers exactly as it does for an account without that permission.

An account that must change its password (`users.must_change_password`) receives
**403** `PASSWORD_CHANGE_REQUIRED` on every `/api/v1/protected/*` and, since HOS-4427,
every `/api/v1/admin/*` route, before the permission check. The only exempt route of
both tiers is `POST /api/v1/protected/auth/change-password`; reading the session and
signing out live outside them. The gate is `mustChangePasswordGate`
(`apps/api/src/middlewares/must-change-password.ts`).

### The one-address rule (HOS-1810)

Accommodation and venue follow "one listing = one physical place = one address". When a publish (`POST /api/v1/protected/{accommodations,venues}/:id/publish`) or an edit that moves the address of a `PUBLISHED` listing (`PATCH /api/v1/protected/{accommodations,venues}/:id`) would put the listing on a place another `PUBLISHED`, live listing of the **same owner and the same vertical** already holds, the answer is 409 `ALREADY_EXISTS` with `details: { reason: 'DUPLICATE_LOCATION', existingListingId }`. The stored address does not change.

It is a business rule, so it sits at step 6 of the order: a malformed id is 400 first, and a listing the caller does not own is 404 first, never 409. A duplicate held by **another owner** never blocks and is never mentioned in any response; it only appears in the admin report (`GET /api/v1/admin/{accommodations,venues}/location-duplicates`). A listing with an admin exception (`POST|DELETE /api/v1/admin/{accommodations,venues}/:id/location-exception`, reason required, 400 without it) is never blocked and never counts as an occupant, but only while it stays at the address the exception was granted for (the stored `location_exception_key` must equal its `location_key`); moving it elsewhere is checked like any other listing. Granting on a listing with no comparable address answers 409 `ALREADY_EXISTS` with `reason: 'LOCATION_EXCEPTION_NEEDS_KEY'`. An address without a number or written `s/n` has no key and is never a duplicate. Drafts are not blocked: the protected `GET` of a listing only carries `locationDuplicate: boolean` as a warning.

**Owner-requested exceptions (HOS-2192).** The owner asks for the exception with `POST /api/v1/protected/{accommodations,venues}/:id/location-exception-request` (body `{ reason }`, 10 to 500 characters). It authorizes by row ownership: it declares no permission, and a listing that is not the caller's answers 404 (never 403, never 409). The business rules are 409 `ALREADY_EXISTS` with a top-level `reason`: `LOCATION_EXCEPTION_NEEDS_KEY` (no comparable address), `LOCATION_EXCEPTION_ALREADY_GRANTED`, `LOCATION_EXCEPTION_REQUEST_PENDING` (at most one pending request per listing) and `LOCATION_EXCEPTION_NOT_NEEDED` (no other published listing of the owner shares the address). The admin resolves it with `POST /api/v1/admin/{accommodations,venues}/location-exception-requests/:requestId/approve|reject` (permission `listing.locationException.manage`); a request already resolved answers 409 `LOCATION_EXCEPTION_REQUEST_NOT_PENDING`, and one whose listing changed address since answers 409 `LOCATION_EXCEPTION_REQUEST_STALE` (the request becomes `SUPERSEDED`). `DELETE .../:id/location-exception` answers 409 `LOCATION_EXCEPTION_REVOKE_CONFLICT` with `details.existingListingId` when the listing is `PUBLISHED` and another published listing of the same owner holds the same address; nothing changes. Every grant, request, approval, rejection and removal is appended to `location_exception_event` with its actor and date.

**`DUPLICATE_LOCATION` wins over `LIMIT_REACHED`.** On publish the duplicate check runs in `ListingPublicationService.publish` before PB1, and the plan cap is enforced inside PB1 (the publish routes declare no `limit` for the listing-access middleware), so an owner at the cap who publishes onto an address already published gets 409 `DUPLICATE_LOCATION`, and only an owner publishing a free address gets 403 `LIMIT_REACHED`. A caller without coverage or capability still gets the listing-access 403 first, as before. Moving the address of a published listing consumes no quota slot, so no limit check applies to that PATCH.

### The coverage step (V5.3, HOS-1457)

**Experience departures (HOS-1040).** `GET/POST /protected/experiences/{experienceId}/departures` and `PATCH/DELETE /protected/experiences/{experienceId}/departures/{departureId}` check input shape before ownership. A missing, deleted or foreign parent or departure returns 404. Creation requires the departure entitlement; an edit that adds a slot also checks the entitlement and limit. Cancelling and deleting remain available if the allowance is lost. The public `GET /public/experiences/{experienceId}/departures` only serves published, non-deleted experiences. It returns future `SCHEDULED` and `FULL` departures in chronological order, limited by the owner's effective allowance. It omits `CANCELLED` and deleted departures and does not expose owner notes or audit fields.

Listing access runs inside business rules (step 6 of the HTTP order), after
request shape and resource existence or ownership. The route factory wraps the
validated handler, so an invalid body receives 400 before listing access runs.
The listing resolver then evaluates its own steps 3, 4, 4b, 5, 6 and 7 in order. Step 4b returns 409 `ALREADY_EXISTS` with `details: { reason: 'SECTION_ABSENT', section }` to the owner when a requested section is absent for the listing's business lines; a foreign subject receives 404 `NOT_FOUND`. A create (CREATE) does not run step 4b — there is no stored listing to compare against — so the same inconsistency inside a create body is a 400 `VALIDATION_ERROR` from the service instead.

| Listing decision | HTTP status | `error.code` | Public `error.details` |
|---|---|---|---|
| `NOT_FOUND` | 404 | `NOT_FOUND` | None; body matches the entity ownership 404 |
| `FORBIDDEN` | 403 | `FORBIDDEN` | None |
| `NO_COVERAGE` | 403 | `ENTITLEMENT_REQUIRED` | `{ entitlementKey: null, reason: 'NO_COVERAGE' }` |
| `SECTION_ABSENT` (owner) | 409 | `ALREADY_EXISTS` | `{ reason: 'SECTION_ABSENT', section }` |
| `SECTION_ABSENT` (foreign subject) | 404 | `NOT_FOUND` | None; same hidden-resource response as a missing listing |
| `NO_CAPABILITY` | 403 | `ENTITLEMENT_REQUIRED` | `{ entitlementKey }` |
| `NO_CAPABILITY` on `PUBLISH` without a live non-trial title | 403 | `FORBIDDEN` | Message: `subscription_required` (same response as PB1 when the trial cannot start) |
| `NO_PLANS_AVAILABLE` | 403 | `FORBIDDEN` | Message: `no_plans_available` (la vertical no tiene ninguna versión de plan vigente y vendible; no es `subscription_required`: no hay nada que contratar) |
| `LIMIT_REACHED` | 403 | `LIMIT_REACHED` | `{ limitKey, currentCount, maxAllowed }` |

For listing-access limits, `currentCount` is always `requested - 1`. In particular,
the venue active-events replacement requests the resulting active count only when
it increases, so this is the resulting count minus one, not an independent stored
count. A no-net-increase edit requests zero and therefore passes even when the key
is absent (whose effective maximum is zero).

**Listing photos (HOS-2495).** Accommodation, venue and experience photos are capped by step 7 alone, against the owner's effective `max_photos_per_{vertical}` (plan + add-ons + courtesy + permanent grant, or the pre-trial draft allowance). A gallery `addMedia` and a gallery upload through `POST /api/v1/protected/media/upload-entity` ask for `visible non-featured + 1`; a featured upload asks for `requested: 1`, so an owner at the gallery cap can still change the cover. The refusal is 403 `LIMIT_REACHED` with `{ limitKey, currentCount, maxAllowed }`. Listing verticals no longer answer 422 `GALLERY_LIMIT_EXCEEDED` (only destination, event and post keep a literal cap) nor 429 `QUOTA_EXCEEDED` for photos. `GET .../{id}/photo-allowance` never answers 403: an owner without coverage reads `status: 'NONE'`. Clients render every one of these through `translateApiError`; the raw `message` ("Limit reached", "Entitlement required") is never shown.

An administrative action with actor and subject on the same account receives
403 `FORBIDDEN` at listing step 3. For action 15, the subject is the owner read
from the listing row; coverage, entitlements and limits (steps 5 through 7)
are evaluated for that owner. V5.7 adds `UNAUTHENTICATED` as 401 `UNAUTHORIZED`.

### Commercial proposals (HOS-3250)

`/api/v1/admin/commercial-proposals`. Refusals follow the order above: 401, 403,
400 input shape, 404, then business rules. The reason travels in `error.reason`.
The content reasons (all but `PROPOSAL_PDF_TOO_LARGE` in the 422 and 400 rows)
publish `error.details` `{ path }` (for example `lines.0.complements.1`), in
every environment; the path never carries the text typed. No other proposal
refusal publishes `details`.

| `error.reason` | Status | `error.code` |
|---|---:|---|
| `PROPOSAL_NOT_FOUND`, `PROPOSAL_USER_NOT_FOUND` | 404 | `NOT_FOUND` |
| `PROPOSAL_DUPLICATE_VERTICAL`, `PROPOSAL_TEXT_NOT_PRINTABLE` | 400 | `VALIDATION_ERROR` |
| `PROPOSAL_PLAN_NOT_AVAILABLE`, `PROPOSAL_KEY_NOT_ALLOWED`, `PROPOSAL_COMPLEMENT_NOT_ALLOWED`, `PROPOSAL_PDF_TOO_LARGE` | 422 | `VALIDATION_ERROR` |
| `PROPOSAL_NO_DRAFT`, `PROPOSAL_DRAFT_CHANGED`, `PROPOSAL_DRAFT_EXISTS`, `PROPOSAL_NOT_ISSUED`, `PROPOSAL_EXPIRED`, `PROPOSAL_NOT_LATEST_VERSION`, `PROPOSAL_SEND_KEY_CONFLICT`, `PROPOSAL_OUTCOME_ALREADY_SET`, `PROPOSAL_NO_OUTCOME`, `PROPOSAL_NOT_ACCEPTED`, `PROPOSAL_ALREADY_CONVERTED`, `PROPOSAL_ERASED` | 409 | `ALREADY_EXISTS` |

## Six rules

### Promo code redemption

| `error.reason` | Status | `error.code` |
|---|---:|---|
| `PROMO_CODE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `PROMO_CODE_NOT_A_TRIAL_EXTENSION` | 422 | `VALIDATION_ERROR` |
| `PROMO_CODE_NOT_FOR_VERTICAL` | 422 | `VALIDATION_ERROR` |
| `PROMO_CODE_NOT_AVAILABLE` | 422 | `VALIDATION_ERROR` |
| `PROMO_NO_ELIGIBLE_SUBSCRIPTION` | 422 | `VALIDATION_ERROR` |
| `PROMO_NOT_OFFERED_TO_MANUAL_PAYER` | 422 | `VALIDATION_ERROR` |
| `PROMO_CODE_ALREADY_REDEEMED` | 409 | `ALREADY_EXISTS` |
| `PROMO_NOT_COMBINABLE` | 409 | `ALREADY_EXISTS` |
| `PROMO_UNSUPPORTED_CURRENCY` | 422 | `VALIDATION_ERROR` |
| `PROMO_BELOW_PROVIDER_MINIMUM` | 422 | `VALIDATION_ERROR` |
| `PROMO_MUTATION_NOT_APPLIED` | 500 | `INTERNAL_ERROR` |
| `NO_TRIAL` | 422 | `VALIDATION_ERROR` |
| `TRIAL_ENDED` | 422 | `VALIDATION_ERROR` |
| `CEILING_REACHED` | 422 | `VALIDATION_ERROR` |
| `REDEMPTION_KEY_CONFLICT` | 409 | `ALREADY_EXISTS` |
| `PARTNER_APPLICATION_PENDING` | 409 | `ALREADY_EXISTS` |
| `PARTNER_APPLICATION_WAIT_ACTIVE` | 409 | `ALREADY_EXISTS` |
| `PARTNER_APPLICATION_UNAVAILABLE` | 409 | `ALREADY_EXISTS` |
| `PARTNER_APPLICATION_WAIT_NOT_ACTIVE` | 409 | `ALREADY_EXISTS` |
| `PARTNER_APPLICATION_NOT_PENDING` | 409 | `ALREADY_EXISTS` |
| `PARTNER_ALREADY_CLAIMED` | 409 | `ALREADY_EXISTS` |
| `PARTNER_CLAIM_ACCOUNT_ALREADY_OWNS` | 409 | `ALREADY_EXISTS` |
| `PARTNER_CLAIM_ACCOUNT_EXISTS` | 409 | `ALREADY_EXISTS` |
| `PARTNER_CLAIM_EMAIL_MISMATCH` | 403 | `FORBIDDEN` |

The public Partner application form (`POST /api/v1/protected/partner-applications`) tells the applicant the exact cause of a 409 (HOS-2242, owner decision; accepted cost: anyone can learn whether an address has a pending or a rejected application). `PARTNER_APPLICATION_PENDING` means the email already has a pending application. `PARTNER_APPLICATION_WAIT_ACTIVE` means it is inside the wait after a rejection, and publishes `error.details.reapplyAfter` (ISO instant); if that date cannot be computed the answer is `PARTNER_APPLICATION_UNAVAILABLE` instead, with no details.

### Public plan publication (ACC:18, HOS-3532)

`POST /api/v1/admin/plan-catalog/plans/{planId}/versions/preview` and
`POST /api/v1/admin/plan-catalog/plans/{planId}/versions` authorize
`system.maintenanceMode.write` before reading the plan. After input validation and
the missing-plan check, a PRIVATE plan is refused before publication validation
or writes. No current version is changed and no new version is created.

| `error.reason` | Status | `error.code` |
|---|---:|---|
| `PRIVATE_PLAN_VERSION_NOT_ALLOWED` | 422 | `VALIDATION_ERROR` |

### Cycle price (ACC:19, HOS-1515)

`POST /api/v1/admin/billing-prices/preview` previews the confirmation;
`POST /api/v1/admin/billing-prices` confirms and sets the price. The route checks
401 authentication, then 403 route permission (`FORBIDDEN`; actors other than
`SUPER_ADMIN` lack the exclusive permission), then 400 input shape
(`VALIDATION_ERROR`). Business rejections follow this order: 404 unknown plan
version; 422 private version; 422 non-sellable version; 422 below provider minimum; 422 above provider
maximum; 422 cycle no longer than grace; 409 version with customers; 409 price
changed since preview; 422 unchanged price. A `current=false` version remains
eligible when it is sellable. Service-only `INVALID_CYCLE_PRICE_INPUT` maps to
422 if it reaches the handler after route validation.

| `error.reason` | Status | `error.code` |
|---|---:|---|
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `PLAN_VERSION_NOT_FOUND` | 404 | `NOT_FOUND` |
| `PRIVATE_PLAN_VERSION_NOT_ALLOWED` | 422 | `VALIDATION_ERROR` |
| `PLAN_VERSION_NOT_SELLABLE` | 422 | `VALIDATION_ERROR` |
| `CYCLE_PRICE_BELOW_PROVIDER_MINIMUM` | 422 | `VALIDATION_ERROR` |
| `CYCLE_PRICE_ABOVE_PROVIDER_MAXIMUM` | 422 | `VALIDATION_ERROR` |
| `CYCLE_NOT_LONGER_THAN_GRACE` | 422 | `VALIDATION_ERROR` |
| `PLAN_VERSION_HAS_CUSTOMERS` | 409 | `ALREADY_EXISTS` |
| `CYCLE_PRICE_CHANGED_SINCE_PREVIEW` | 409 | `ALREADY_EXISTS` |
| `CYCLE_PRICE_UNCHANGED` | 422 | `VALIDATION_ERROR` |
| `INVALID_CYCLE_PRICE_INPUT` | 422 | `VALIDATION_ERROR` |

This PR proposes these messages and codes (BS); a separate documentation PR
records them in the spec after merge.

### Plan migration: retirement and price increase (ACC:17, HOS-1612, HOS-1615)

`GET /api/v1/admin/plan-migrations/options`, `POST /api/v1/admin/plan-migrations/preview`,
`POST /api/v1/admin/plan-migrations`, `GET /api/v1/admin/plan-migrations/retired-versions`,
`GET /api/v1/admin/plan-migrations`,
`GET /api/v1/admin/plan-migrations/{id}` and
`POST /api/v1/admin/plan-migrations/{id}/cancel` require `billing.migratePlan`. The order is
401 (missing session or guest), 403 (missing permission), 400 (invalid input),
404 (unknown version or migration), then business rules. A version outside the eligible
catalog is reported as 404 only when it does not exist. A PRIVATE source or target
is rejected in both preview and launch, immediately after existence checks and
before any writes. Each owned rejection uses its literal reason as `error.code`
and `error.reason`, except `PRIVATE_PLAN_VERSION_NOT_ALLOWED`, whose code is
`VALIDATION_ERROR`.

| `error.reason` | Status | `error.code` |
|---|---:|---|
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `ADMINISTRATIVE_ACTION_FORBIDDEN` |
| `INVALID_PLAN_MIGRATION_INPUT` | 400 | `INVALID_PLAN_MIGRATION_INPUT` |
| `PLAN_VERSION_NOT_FOUND` | 404 | `PLAN_VERSION_NOT_FOUND` |
| `PRIVATE_PLAN_VERSION_NOT_ALLOWED` | 422 | `VALIDATION_ERROR` |
| `PLAN_MIGRATION_SOURCE_NOT_RETIRED` | 422 | `PLAN_MIGRATION_SOURCE_NOT_RETIRED` |
| `PLAN_MIGRATION_TARGET_NOT_SELLABLE` | 422 | `PLAN_MIGRATION_TARGET_NOT_SELLABLE` |
| `PLAN_MIGRATION_VERTICAL_MISMATCH` | 422 | `PLAN_MIGRATION_VERTICAL_MISMATCH` |
| `PLAN_MIGRATION_SAME_VERSION` | 422 | `PLAN_MIGRATION_SAME_VERSION` |
| `PLAN_MIGRATION_INCREASE_OTHER_PLAN` | 422 | `PLAN_MIGRATION_INCREASE_OTHER_PLAN` |
| `PLAN_MIGRATION_INCREASE_SOURCE_CURRENT` | 422 | `PLAN_MIGRATION_INCREASE_SOURCE_CURRENT` |
| `PLAN_MIGRATION_INCREASE_CYCLE_MISSING` | 422 | `PLAN_MIGRATION_INCREASE_CYCLE_MISSING` |
| `PLAN_MIGRATION_COHORT_CHANGED` | 409 | `PLAN_MIGRATION_COHORT_CHANGED` |
| `PLAN_MIGRATION_EMPTY_COHORT` | 409 | `PLAN_MIGRATION_EMPTY_COHORT` |
| `PLAN_MIGRATION_NOT_FOUND` | 404 | `PLAN_MIGRATION_NOT_FOUND` |
| `PLAN_MIGRATION_ALREADY_CANCELLED` | 409 | `PLAN_MIGRATION_ALREADY_CANCELLED` |

Route-level authentication and validation retain the standard `UNAUTHORIZED`,
`FORBIDDEN` and `VALIDATION_ERROR` codes. Successful launch records one
`BILLING_MUTATION` audit with `administrativeAction: ACC_17`. Successful cancellation
records the same action with the migration id; rejected cancellations do not audit.

### Addon version publication (ACC:20, HOS-1595)

`POST /api/v1/admin/billing-addon-products/{productId}/version-publication/preview`
previews the current and proposed policy, price, and count of live instances still
anchored to the current version. `POST` to the same path without `/preview`
publishes with `expectedCurrentVersionId` and `expectedCurrentPrice`. Both require
`billing.publishAddonVersion` and reject in order: 401 session, 403 permission,
400 body or path shape, 404 product or version, then business rules. The version
must belong to the product's addon. Price changes are refused while the product
has live instances; a version change at the same price remains allowed. Successful
publication records a `BILLING_MUTATION` audit with `administrativeAction: ACC_20`.

| `error.reason` | Status | `error.code` |
|---|---:|---|
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `ADDON_PRODUCT_NOT_FOUND`, `ADDON_VERSION_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADDON_VERSION_OF_ANOTHER_ADDON`, `ADDON_PRODUCT_HAS_LIVE_INSTANCES`, `ADDON_PRODUCT_CHANGED_SINCE_PREVIEW` | 409 | `ALREADY_EXISTS` |
| `ADDON_VERSION_INCOMPATIBLE_WITH_CHARGE_KIND`, `ADDON_PRICE_BELOW_PROVIDER_MINIMUM`, `ADDON_PRICE_ABOVE_PROVIDER_MAXIMUM`, `ADDON_PRODUCT_UNCHANGED`, `INVALID_ADDON_VERSION_PUBLICATION_INPUT` | 400 | `VALIDATION_ERROR` |

These route codes and messages are proposed for owner approval under BS.

### Addon catalog editor creation (ACC:20, HOS-1625)

Product retirement uses `GET`, `POST` and `DELETE /api/v1/admin/billing-addon-products/{productId}/retirement`. All require `billing.publishAddonVersion`; the response order is 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 400 `VALIDATION_ERROR` for malformed UUID, then 404 `NOT_FOUND` (`ADDON_PRODUCT_NOT_FOUND`). The response is `{ productId, retiredAt }`, with an ISO timestamp or `null`. `POST` and `DELETE` are idempotent and audit `BILLING_MUTATION` with `ACC_20`. Retired products leave offers and paid purchases return the existing 404 `ADDON_PRODUCT_NOT_FOUND`; acquired instances keep their status and version.

`GET /api/v1/admin/addon-catalog` reads addons, immutable versions, saleable
products and live instance counts. `POST /api/v1/admin/addon-catalog/addons`
creates an addon with its first version; `POST /api/v1/admin/addon-catalog/addons/{addonId}/versions`
appends a version; `POST /api/v1/admin/billing-addon-products` creates its product.
All four require `billing.publishAddonVersion`. Each successful creation records
`BILLING_MUTATION` with `administrativeAction: ACC_20`. The HTTP order is 401,
403, 400, 404, then business rules.

| `error.reason` | Status | `error.code` |
|---|---:|---|
| Malformed body or path | 400 | `VALIDATION_ERROR` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `INVALID_ADDON_CREATION_INPUT`, `INVALID_ADDON_VERSION_CREATION_INPUT`, `ADDON_CATALOG_KEY_INVALID`, `ADDON_SCOPE_KEY_UNSUPPORTED` | 400 | `VALIDATION_ERROR` |
| `ADDON_NOT_FOUND`, `ADDON_VERSION_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADDON_ALREADY_EXISTS`, `ADDON_VERSION_DUPLICATE_KEY`, `ADDON_PRODUCT_ALREADY_EXISTS`, `ADDON_VERSION_OF_ANOTHER_ADDON` | 409 | `ALREADY_EXISTS` |
| `ADDON_VERSION_INCOMPATIBLE_WITH_CHARGE_KIND`, `ADDON_PRICE_BELOW_PROVIDER_MINIMUM`, `ADDON_PRICE_ABOVE_PROVIDER_MAXIMUM`, `INVALID_ADDON_VERSION_PUBLICATION_INPUT` | 400 | `VALIDATION_ERROR` |

These editor creation responses are proposed for owner approval under BS.

### R1 — `INTERNAL_ERROR` belongs to 5xx alone

A 4xx labelled `INTERNAL_ERROR` tells the client the failure is ours and worth a
retry, when the request itself is what needs to change (H-105). Both formatters
resolve the code through the single table in
[`utils/http-error-codes.ts`](../src/utils/http-error-codes.ts); an unlisted
status falls back by class, never to `INTERNAL_ERROR` for a 4xx.

### R1b — a 5xx never echoes the error's own message (HOS-2296)

Whatever status a formatter computes at 500 or above answers the generic text
(`An unexpected error occurred` from `handleRouteError`, the configured
`API_RESPONSE_ERROR_MESSAGE` from the global handler) with no `details`. The
`code` stays. The real message is in the log: both formatters log the original
error before responding. The rule keys on the COMPUTED status, never on a list
of codes, so a code added to either status table is covered
([`utils/server-error-masking.ts`](../src/utils/server-error-masking.ts)). A
status below 500 keeps its message and details untouched (HOS-700).
`HOSPEDA_API_DEBUG_ERRORS` lifts the masking in any environment where it may be
set; the env schema refuses it in production. `reason` is outside this rule:
`handleRouteError` keeps it (the web app branches on it for some 502/503), the
global handler masks it, as before.

### R2 — 401 before 403, always

A permission guard never runs ahead of the session guard. 401 means "I don't
know who you are" and sends the client to the login screen; 403 means "I know
who you are and it isn't enough". An administrator whose session expired must
not be told they lack permissions they hold.

Note the trap that caused H-165: the guest actor carries a **real UUID**
(`00000000-0000-4000-8000-000000000000`), so `!actor?.id` never fires. Ask
`isGuestActor(actor)`.

### R3 — the public tier does not require write permissions

A route under `/public/` whose service demands a `*_EDIT` permission is a design
error, not a restriction: it answers 403 to everyone and the endpoint is dead
(H-38). What keeps a public payload safe is the query — `visibility: PUBLIC`,
`lifecycleState: ACTIVE`, soft-delete — not a gate. On cached public prefixes the
gate cannot protect anything anyway: the cache runs before auth and its key
carries no `Authorization`.

### R4 — the twin formatters agree

`handleRouteError` (`utils/response-helpers.ts`) catches inside the route
factory; `createErrorHandler` (`middlewares/response.ts`) is `app.onError`. The
same error must produce the same body regardless of where in the stack it was
thrown. They previously held separate copies of the mapping "kept in sync by
comment" and drifted twice — HOS-283, then H-105. There is now one table and
nothing to sync.

#### `error.details` is debug-only, except for two public-contract codes

`error.details` is normally a **debug-only** field: both formatters strip it
unless `HOSPEDA_API_DEBUG_ERRORS` is on, so the server log keeps the structured
payload and the client gets only `code` + `message` (R5). `createErrorHandler`
(the global `app.onError`) has always emitted `details` for every 4xx
regardless of debug mode, though — a divergence between the two formatters
that stayed invisible because the limit/entitlement gate tests of the day
mounted their own hand-rolled `onError` instead of exercising
`handleRouteError` (HOS-700).

Two codes carry `details` the client is meant to read, so their `details` is
now emitted by `handleRouteError` too, with `HOSPEDA_API_DEBUG_ERRORS` off.
There are also narrow exceptions for `ALREADY_EXISTS` when
`reason: 'SECTION_ABSENT'` (the response publishes its section details so the
client can identify which section is unavailable) and when
`reason: 'DUPLICATE_LOCATION'` (it publishes the caller's own `existingListingId`), and the other
exact reasons listed in the table below. Other `ALREADY_EXISTS`
errors keep the debug-only behavior.

`VALIDATION_ERROR` gets the same narrow treatment for business-line
rejections: the response publishes `details: { field: 'businessLines', reason }`
so the owner form can show which rule rejected the selection. The gate accepts
only the top-level `reason: 'BUSINESS_LINES_INVALID'` the service tags the error
with — both owner handlers (create and patch) propagate `result.error.reason`
when they rebuild the `ServiceError` — and never the shape of `details` itself,
so an unrelated `VALIDATION_ERROR` that happened to mimic that payload keeps its
`details` debug-only. This is not an opening of the whole code.

| `error.code` | `details` shape | Why the client needs it |
|---|---|---|
| `LIMIT_REACHED` | `{ limitKey, currentCount, maxAllowed, usagePercent, upgradeAudience, ... }` | `apps/web/src/lib/billing-limit-error.ts` reads `limitKey` to render the limit-specific toast (which limit, and the addon that unlocks it) instead of the generic fallback. |
| `ENTITLEMENT_REQUIRED` | `{ entitlementKey, ... }` | Same reasoning — the client needs to know which entitlement is missing to route the upgrade. |
| `PARTNER_TYPE_IN_USE` | `{ partnerTypeId, count }` | The admin partner-type catalog says how many partners still use the type before the admin reassigns them (HOS-2336 AC-3.4). Admin-only routes; no partner data travels, only the count. |
| `ALREADY_EXISTS` with `reason: 'SECTION_ABSENT'` | `{ reason: 'SECTION_ABSENT', section }` | The client needs the absent section identifier to explain why the requested content cannot be saved. |
| `ALREADY_EXISTS` with `reason: 'AGREEMENT_CHILD_ACT_ON_PAYER'` | `{ payerSubscriptionId }` | The client redirects an authorized child act to its aggregate payer. Services must check ownership before returning this reason. Other agreement refusal reasons keep debug-only details. |
| `ALREADY_EXISTS` (only `DUPLICATE_REQUEST` and `ALREADY_MEMBER`), the reason itself as code (HOS-3195) or `VALIDATION_ERROR`, with a venue reservation `reason` (`NO_AVAILABILITY`, `INVALID_TRANSITION`, `TOO_LATE_TO_CANCEL`, `KIND_NOT_ALLOWED_FOR_BUSINESS_LINE`, ... see `VENUE_RESERVATION_REASONS`) | `{ reason }` | The booking island and the panel branch on `details.reason` to say why a request or a transition was refused (HOS-2275). The gate is the closed value set (`isVenueReservationReason`), never the shape of `details`. |
| `ALREADY_EXISTS` with `reason: 'DUPLICATE_LOCATION'` | `{ reason: 'DUPLICATE_LOCATION', existingListingId }` | The owner editor links to the listing that already holds the address. The id is always one of the caller's own listings: a duplicate held by another owner never produces this error. |
| `ALREADY_EXISTS` with `reason: 'DIRECT_EMAIL_AUDIENCE_CHANGED'` | `{ recipientCount, excluded, audienceRevision }` | The panel tells the admin how many people the group has now before they confirm again (HOS-3829). The route parses it with `DirectEmailAudienceChangedDetailsSchema`: numbers only, never a name or an address, because error details end up in logs. Admin-only route. |
| `ALREADY_EXISTS` with `reason: 'MODERATION_ALREADY_RESOLVED'` | `{ currentState }` | The admin moderation queue says that someone else already decided and shows the state the item is in now (HOS-4141). Admin-only routes; no user data travels. |

An operator with `LISTING_MODERATE` may approve a pending photo they uploaded,
including a cover proposal. The panel warns before confirming; the photo retains
its uploader ID and records the same user ID as reviewer.
| `ALREADY_EXISTS` with `reason: 'LOCATION_EXCEPTION_REVOKE_CONFLICT'` | `{ reason: 'LOCATION_EXCEPTION_REVOKE_CONFLICT', existingListingId }` | The admin form links to the owner's other published listing that would share the address once the exception is removed. Admin-only route; the id is the same owner's. |
| `VALIDATION_ERROR` with `reason: 'AI_PROVIDER_URL_NOT_ALLOWED'` | `{ field: 'metadata.baseURL', reason }` | The admin AI credential form shows the refusal next to the address (HOS-4435). It never says what the name resolves to nor which check failed. Admin-only routes: saving, rotating the key, listing the models and previewing them, because the stored address is checked again before the key is sent. |
| `VALIDATION_ERROR` with `reason: 'AI_KEY_REQUIRED_FOR_NEW_HOST'` | `{ field: 'plaintextKey', reason }` | The same form asks for the key again when the credential moves to another server (HOS-4435). No part of the stored key travels. |
| `VALIDATION_ERROR` with `reason: 'BUSINESS_LINES_INVALID'` | `{ field: 'businessLines', reason }` | `apps/web/src/lib/forms/field-errors.ts` maps `details.reason` to the business-line selector's message; without it production falls back to the generic banner instead of naming the rejected rule. |
| `VALIDATION_ERROR` with `reason: 'SECTION_ABSENT'` | `{ reason: 'SECTION_ABSENT', section }` | The admin create form needs the absent section identifier to explain which section the selected business lines do not offer. |
| `VALIDATION_ERROR` with `reason: 'NO_SOURCE_TEXT'` | `{ reason: 'NO_SOURCE_TEXT' }` | "Traducir con IA" on a field whose Spanish source is empty (HOS-2658 AC-20). The translations section tells the owner to write the Spanish first instead of showing a generic error. Gated on the code AND the exact top-level reason; carries no listing data. |
| `VALIDATION_ERROR` (422) with `reason: 'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE'` | `{ addonVersionId, why }` | The private plan editor says which chosen add-on cannot be folded and why (HOS-2211). Admin-only routes; both values describe the caller's own request and the catalog. |
| Agreement refusal reasons (HOS-2211 minor 6), matched by reason via `isAgreementReasonWithDetails` (`utils/agreement-error-reasons.ts`) | see the shapes below | The client renders the cause of each agreement refusal instead of the generic copy. Gated on the exact top-level `error.reason`, never on the code or the shape. |

The agreement reasons and the `details` each one promises. On the public LINK tier the blocking refusals travel without `details` and collapse into one `AGREEMENT_NOT_AVAILABLE` (AC-4.12), and the 410 `AGREEMENT_LINK_NO_LONGER_VALID` carries only `cause`. The other link refusals keep their own reason, such as `NEW_PAID_SIGNUPS_FROZEN`, `AGREEMENT_NOT_CARD`, `COMMITMENT_TAKEN`, `PREVIOUS_ATTEMPT_*` and `PAYER_EMAIL_REQUIRED`, and the provider answers keep their public `details.cause` (AC-3.19):

| `error.reason` | `details` shape | Why the client needs it |
|---|---|---|
| `AGREEMENT_LINK_NO_LONGER_VALID` | `{ cause }` (`REPLACED`, `REVOKED`, `VERSION_CLOSED`, `USED`, `EXPIRED`) | The link page says which way the link died instead of a generic "gone". |
| `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION`, `AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT` | `{ blocking: AgreementBlockingRow[] }` | The admin wizard names the blocking rows. |
| `AGREEMENT_CHILD_ACT_ON_PAYER` | `{ payerSubscriptionId }` | The admin routes the act to the payer instead of the child. |
| `AGREEMENT_ALREADY_OFFERED`, `AGREEMENT_ALREADY_LIVE` | `{ existingAgreementId }` | The wizard switches to the existing agreement. |
| `AGREEMENT_END_MODE_NOT_AVAILABLE` | `{ allowedModes }` | The dialog lists the end modes the version actually allows. |
| `AGREEMENT_PROVIDER_REJECTED_AMOUNT` | `{ versionId }` | The wizard marks the refused version `FAILED`. |
| `AGREEMENT_VERSION_NOT_OFFERED` | `{ offeredVersionId }` | The card points at the version that is still offered. |
| `AGREEMENT_PREVIOUS_NOT_ENDED` | `{ previousAgreementId }` | The card shows the previous agreement's end date. |
| `AGREEMENT_TOURIST_VIP_REDUNDANT` | `{ inheritingSubscriptionId }` | The wizard names the subscription that already grants Tourist VIP. |
| `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` | `{ providerAmountMinor }` | The apply dialog shows the provider amount and asks to confirm. |
| `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE` | `{ addonVersionId, why }` | The private-plan editor explains which complement and why. |
| `AGREEMENT_CUSTOMER_EXISTS` | `{ userId }` | The wizard switches to the existing account and shows its blockers. |

This list is deliberately short — a conservative choice over opening `details`
on every 4xx, made explicitly by the issue owner (see HOS-700's decision
comment) because widening it changes the public contract of every route that
passes through `handleRouteError`. The `ALREADY_EXISTS` and `VALIDATION_ERROR`
exceptions are gated by an exact, machine-readable reason; other errors with
those codes keep debug-only details. Adding another public details case is a contract change: update
`PUBLIC_DETAILS_ERROR_CODES` in `utils/response-helpers.ts` **and** this table
in the same PR — do not fall back to "make it match the global handler" for
every code.

### R5 — an error body never carries SQL, a stack, or the raw input

The server log keeps all of it. The client gets the code and a message. This is
also what makes the 404-for-foreign-rows rule tolerable: support still sees
`Ownership denied` with the actor and the id.

### R6 — a thrown 5xx reaches Sentry once (HOS-3617)

Both formatters report the original error through
[`utils/capture-server-error.ts`](../src/utils/capture-server-error.ts), keyed on
the FINAL status:

| Final status | Sentry event |
|---|---|
| below 500 | no |
| 501 | no |
| 503, 504 | yes, `warning` |
| any other 5xx | yes, `error` |

Always pass the object that was thrown, never a wrapper. Sentry marks an error
OBJECT when it captures it and skips it afterwards, with two consequences:

- **One cause, one event.** Two responses that throw the same `Error` instance (a
  cached rejected promise, for example) send one event, not two. This is
  intended. Distinct instances always send their own.
- **The first capture decides the level and the tags.** An error captured before
  its final status is known keeps `error` and has no `http_status`, whatever it
  ends up answering. So the formatters are the only ones that capture an error
  thrown on a route: a route that captures by hand must answer by hand too, as
  the media routes do, and never rethrow what it captured.

The `catch` in `sentryMiddleware` does not compete with them: Hono hands a thrown
`Error` to `app.onError` before it can get there. It only sees what no formatter
answers (a thrown non-`Error`, or an error rethrown because response formatting is
disabled).

 `createErrorResponse` does not capture, so a
route that answers a 5xx by hand, without throwing, reports nothing unless it
does so itself. A database error leaves the process without its message: only
SQLSTATE and schema names travel, as `db_*` tags
([`lib/sentry-sql-scrub.ts`](../src/lib/sentry-sql-scrub.ts)).

## Why a foreign resource answers 404

A 403 for a row that exists but is not yours, against a 404 for one that does
not exist, tells any caller which ids are real (H-72). UUID v4 ids are not
brute-forceable, so this is metadata leakage rather than an open door — but the
repo had already settled the question in writing for benefit usages (HOS-376:
*"todo camino ajeno responde 404, nunca 403 — un 403 confirmaría que el id
existe"*), and `accommodation/protected/getById.ts` already complied. Posts and
events dissented only because they delegate to `ownershipMiddleware`.

Both branches now return an **identical** body. A difference in message would
leak exactly what the matching status is there to hide.

**What this costs**: from outside, "exists but is not yours" and "does not
exist" are no longer distinguishable, so a support report loses that hint. The
server log keeps it in full.

### Identical means the whole body, not the status (HOS-600)

H-72 fixed the middleware. HOS-600 found the same leak in **twelve** places that
do the ownership check themselves — five in `src/routes/`, seven in
`@repo/service-core` permission helpers — in two shapes. The second shape is the
one worth remembering, because it survived a review that compared status codes.

`/protected/users/:id` was the visible shape: **403** for a foreign account,
**404** for an unknown id, and the 403's message even named the permission the
caller was missing (*"Only self or users with USER_READ_ALL can view user"*).
Because `findOne` returns soft-deleted rows, it also disclosed accounts that had
been DELETED — not just that an id is real, but that it once was.

`/protected/accommodations/:id` was the invisible shape. Both branches answered
**404 `NOT_FOUND`**. The route hand-wrote `'Accommodation not found'`; the
service composed `` `${entityName} not found` `` → `'accommodation not found'`.
One capital letter, and any status-shaped audit passes it. The experience and
venue twins had copied the same line.

Three rules follow:

1. **The message is composed in one place.** `entityNotFoundError({ entityName })`
   (`@repo/service-core`, `utils/not-found.ts`) builds both branches — the
   missing-row 404 inside `getByField`, and the ownership 404 in the route.
   Never hand-write `'<Entity> not found'` in a route that delegates existence
   to a service: two spellings of one response IS the defect, not the capital.
   Entity names shared between a service and its permissions module live in
   `services/entity-names.ts`, a module that imports nothing — declaring them
   anywhere else produced a cycle in which the class static initialised to
   `undefined` and every message became `'undefined not found'`.
2. **Run the permission check BEFORE the row lookup when that closes the
   oracle.** `user/protected/getById.ts` now refuses a foreign id without
   touching the database. Same body, and no timing difference either.
3. **A refusal names neither the permission nor the id** (rule R5 applied to
   4xx): `'You may only start a subscription for your own venue or experience listing.'`
   and `` `Entity not found: ${entityType} with id ${entityId}` `` were both
   replaced by a single constant shared by the two branches.

The service-layer half is the one no route-shaped grep finds: `canAccessBookmark`,
`canAccessCollection`, `checkCanAccessAlert` and two inline checks inside
`add`/`removeBookmarkFromCollection` all answered 403 for a foreign row without
ever writing `row.ownerId !== actor.id` in a route file. When sweeping for this
class, sweep both layers.

**Test the pair, not the branch.** Two adjacent green assertions —
"403 when foreign" next to "404 when missing" — is what the bug looked like from
inside the suite. Compare the two answers as ONE value
(`expect(foreign).toEqual(missing)`), never with `expect.objectContaining`,
which is blind to a field only one side carries.

### The write paths, and the one exception (HOS-706)

HOS-600 left two families answering 403 for a row that exists and is not yours,
because closing either was a product call rather than a contract repair. The
owner settled both. They resolved in **opposite directions**, and that is the
point worth keeping: the rule is not "403 is always wrong", it is "a refusal may
not disclose existence unless disclosing it is the product".

#### Resolved to 404 — every write path

`_canUpdate` / `_canSoftDelete` / `_canHardDelete` / `_canRestore` /
`_canUpdateVisibility` answered 403 for a foreign row across **15 entities** —
every entity whose table carries an owner column (`ownerId`, `authorId` or
`userId`): accommodation, accommodationReview, alert, destinationReview,
entityComment, event, experience, experienceReview, legacy venue review entity,
ownerPromotion, post, tag, userBookmark, userBookmarkCollection. A caller holding
`*_UPDATE_OWN` learned from that 403 that the id was real.

The fix is one helper, `BaseService._assertWritePermission`, which every write
path reaches through `_getAndValidateEntity`. It runs the hook and passes a
failure through `maskForeignRowRefusal` (`@repo/service-core`,
`utils/foreign-row.ts`). The **authorisation boundary does not move** — the
caller is refused either way; only the disclosure is gone. Because the missing-row
404 (`validateEntity`) and the masked 404 (`entityNotFoundError`) compose the
same `${entityName} not found`, the two answers are byte-identical, not merely
equal in status.

Three refusals stay **403**, each for a different reason, and the mask is
deliberately conditional so they do:

1. **A non-FORBIDDEN error.** An `UNAUTHORIZED` belongs to an earlier tier (R2);
   a plain `Error` is a bug. Neither may be rewritten into a 404.
2. **A row with no owner column.** A catalog entity (amenity, destination,
   partner, attraction, ...) has no ownership dimension, so its 403 discloses
   nothing an admin-tier caller does not already know. Masking it would only make
   the admin panel lie about why a write failed.
3. **A refusal aimed at the row's OWNER.** Then the refusal is about the row's
   STATE, not its existence — `'Cannot edit this accommodation while the owner
   subscription is paused'`, `'Permission denied to update a published event'`.
   The owner already knows the row exists; a 404 would replace an actionable
   reason with a lie. **This is why the mask cannot simply rewrite every 403.**

`updateVisibility` needed its own wiring: it hands `_getAndValidateEntity` a
NO-OP check (that signature cannot carry the requested visibility) and runs the
real gate a few lines below, so "everything goes through `_getAndValidateEntity`"
was true of it while the leak stayed open. That shape is what the second static
assertion in the guard exists to catch.

#### Resolved to 404 (V5.2, DEC-AUTH-001 📌1)

`checkCanView` applies the resource's publication state. A foreign listing that
is not `PUBLISHED` answers **404 `NOT_FOUND`**, with the same response as a
listing that does not exist. This includes a `RESTRICTED` accommodation whose
publication state is unknown. The VIP entitlement does not change this detail
read decision.

## What enforces this

- [`test/utils/error-contract.guard.test.ts`](../test/utils/error-contract.guard.test.ts)
  — six static assertions, each mutation-tested. A new route that leaves the
  contract fails here.
- `createProtectedRoute` throws **at boot** when a route declares `ownership`
  on a parameter it never declared in `requestParams`.
- [`test/middlewares/ownership.contract.test.ts`](../test/middlewares/ownership.contract.test.ts)
  — behaviour, including the assertion that a malformed id never reaches the
  fetcher. Status alone cannot tell the fix from a coincidence.
- [`test/utils/http-status-to-code.guard.test.ts`](../test/utils/http-status-to-code.guard.test.ts)
  — every status carries its code on both formatters, and no 4xx is
  `INTERNAL_ERROR`.
- [`scripts/check-api-static-guards.ts`](../../../scripts/check-api-static-guards.ts), rule `existence-disclosure`
  — HOS-600, for routes that check ownership themselves rather than through the
  middleware. Two assertions: a branch comparing a row's owner to `actor.id`
  may not construct a 403, and a route that delegates existence to
  `service.getById` may not hand-write its own not-found message. Both
  mutation-tested against the original defects.
- `pnpm check:package-scanners`, rule `write-path-existence-disclosure`
  ([`scripts/package-scanners/rules-service-core.ts`](../../../scripts/package-scanners/rules-service-core.ts))
  — HOS-706, the WRITE half, and a sibling of the guard above rather than a
  duplicate: the refusal is built in `packages/service-core`, where no pattern
  over `apps/api/src/routes` can see it. Two assertions: the injected permission
  check may only be invoked inside `_assertWritePermission` (which must call
  `maskForeignRowRefusal`), and a file that fetches a row through
  `_getAndValidateEntity` may not then invoke a write-path hook outside the mask.
  Neither anchors on the literal `403` — a refusal can be built from a constant —
  and both carry instrument checks so a rename cannot leave them green while
  policing nothing. The mask's own decision table is pinned behaviourally by
  [`packages/service-core/test/utils/foreign-row.test.ts`](../../../packages/service-core/test/utils/foreign-row.test.ts),
  which a static guard cannot cover: a mask that rewrote every 403 would satisfy
  the guard and break the owner's refusals.
- [`test/routes/existence-disclosure.paired-probe.test.ts`](../test/routes/existence-disclosure.paired-probe.test.ts)
  — the behavioural half: foreign vs invented id on the users, accommodation,
  experience and venue protected reads, compared as whole bodies. Note it
  un-mocks `@repo/service-core` locally: `test/setup.ts` replaces the package
  globally including `ServiceError` itself, and under that mock every route
  error becomes a 500 — a paired probe would compare two artefacts of the mock
  and pass with the bug in place.

## Webhook ingress answers a provider, not a client (HOS-707)

`POST /api/v1/webhooks/mercadopago` is the one surface where the table above
does not apply, because the caller is MercadoPago and the status is not a
report — it is an **instruction**. MercadoPago retries on 5xx and stops on 2xx,
so the status decides whether the same delivery comes back.

Three situations, two answers:

| Situation | Answer | Why |
|---|---|---|
| The referenced object does not exist at the provider | **200** `{received:true, ignored:'provider-resource-missing'}` | No retry can ever succeed. MercadoPago's dashboard test button sends the fictitious id `123456`; before HOS-707 that answered 500 and bounced forever. |
| The object exists but belongs to another collector | **200**, same body | MercadoPago scopes by collector and answers **404**, not 403, so at the wire this is the row above. |
| The provider genuinely failed — 429, 5xx, timeout, socket error | **500** | The retry is what we want. |
| The provider record is still being written (`incompleteRead`, HOS-1968) | **503** `{received:false, deferred:true}` + `Retry-After: 60` | A deliberate "ask again": still non-2xx, so MercadoPago retries (a 200 would drop the payment). Logged WARN with no Sentry capture, and `loggerMiddleware` logs a 503 that carries `Retry-After` at WARN, not ERROR. |
| Anything unclassified | **500** | Fail-safe: an error we cannot positively identify keeps the pre-HOS-707 behaviour, so a misclassification can never swallow a real failure. |

Two rules specific to this surface:

- **Never a 4xx.** A 4xx says "change the request". The delivery was well-formed
  and correctly signed; MercadoPago has nothing to change. The only honest
  answers are "received, nothing to do" (200) and "I failed, send it again"
  (5xx). This matches what the router already does for a legacy-IPN duplicate
  (`200 {received:true, dropped:'legacy-ipn-duplicate'}`) and for an
  already-processed event.
- **A terminal condition is not an error.** The stored `billing_webhook_events`
  row is marked `processed`, not `failed`, and nothing goes to Sentry — the same
  correction HOS-682 made on the outbound side, where a 404 or a business-rule
  refusal was being logged as a program fault.

## S1 rejections (B3)

`PLAN_NOT_FOR_SALE` and `PLAN_NOT_SELF_SERVICE` are 422 `VALIDATION_ERROR`; `VERTICAL_IN_AGREEMENT` is 409 `ALREADY_EXISTS` (HOS-3587: a live commercial agreement, pending ones included, already covers the vertical; action 6, manual signups and successions over an agreement child answer the same) and `AGREEMENT_TOURIST_VIP_REDUNDANT` is 422 `VALIDATION_ERROR`; `PREVIOUS_ATTEMPT_CLOSING` and `COMMITMENT_TAKEN` are 409 `ALREADY_EXISTS`; `TOURIST_VIP_INHERITED` is 409 `ALREADY_EXISTS`; `PLAN_ALREADY_GRANTED` is 409 `ALREADY_EXISTS` (HOS-2665: the public checkout is for the plan the person already holds through a live permanent grant; a different plan of the same vertical stays allowed; it is checked after `PLAN_NOT_FOR_SALE` and `TOURIST_VIP_INHERITED`, and only on the public checkout, not on action 6). `PLAN_NOT_SELF_SERVICE` means the plan version also accepts manual payment (`plan_version.payment_methods`, HOS-2196), so the team sells it and the public `?opcion=` checkout refuses it (HOS-1739; today Partner). The team creates the subscription with administrative action 6 (HOS-1489), choosing among the methods the plan accepts: a manual one (paid by bank transfer, PM-617) or a card one, which returns the single-use Mercado Pago authorization link. Action 6 answers `PAYMENT_METHOD_NOT_ACCEPTED` (422 `VALIDATION_ERROR`) when the chosen method is not one the plan accepts, and `PROVIDER_REJECTED` (422) or `PROVIDER_BUSY`/`PROVIDER_UNAVAILABLE` (503) when the provider refuses the card authorization. `TOURIST_VIP_INHERITED` means the person already has the benefit; it is not a missing entitlement (`403 ENTITLEMENT_REQUIRED`).

`NEW_PAID_SIGNUPS_FROZEN` answers 409 at HTTP step 6 (business rules), after
resource 404s and S1's own 422 rejections. The first-publish PB1 refusal also
returns `error.reason: FIRST_PUBLISH_PAUSED`; S1 checkout has no reason.

`PROVIDER_REJECTED` is 422 `VALIDATION_ERROR`: the payment provider refused the data of the signup (HOS-1746); a provider outage or 5xx stays a 5xx and is retried.

**Transient provider failure on checkout (HOS-1968).** When MercadoPago throttles (429) or is down (5xx, network, timeout) while the preapproval is created, S1 answers **503** with a `reason` the client can read, never `INTERNAL_ERROR`:

| Provider failure | Status | `error.code` | `error.reason` | `Retry-After` |
|---|---|---|---|---|
| 429 | 503 | `PROVIDER_RATE_LIMITED` | `PROVIDER_BUSY` | Only when MercadoPago sent one (`details.retryAfter` too) |
| 5xx, network, timeout | 503 | `SERVICE_UNAVAILABLE` | `PROVIDER_UNAVAILABLE` | Only when MercadoPago sent one |

The two reasons differ because the retry differs: a 429 is refused before processing, so the creation key is completed and an immediate retry recreates on the same row; a 5xx has an unknown outcome, so the key stays open and a retry inside the creations-sweep window answers 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`. Both are logged at error with Sentry capture, so a sustained outage is visible.

### Pending signup attempt cancellation (HOS-1735)

`GET /api/v1/protected/billing/subscriptions/signup-notice/{billingOptionId}` includes `pendingAttempt`: `null` unless the caller has a live pending attempt for another billing option in the requested vertical; otherwise it contains the attempt plan, authorization-window end, and a resumable checkout URL when the stored creation result is valid. `unconfirmedCharge` is `true` when something the caller cancelled in that vertical may still charge, because no provider read has seen it cancelled; it only drives a warning and never rejects the signup.

`POST /api/v1/protected/billing/subscriptions/{subscriptionId}/pending-attempt-cancellation` returns 200 with `{ subscriptionId, outcome: 'ABANDONED' | 'ALREADY_ABANDONED' }`. An unknown subscription or one owned by another person returns 404 `NOT_FOUND`. `COMMITMENT_TAKEN` and `PREVIOUS_ATTEMPT_IN_PROGRESS` return 409 `ALREADY_EXISTS` with the corresponding `reason`.

### Pending attempt check (HOS-4525)

`POST /api/v1/protected/billing/subscriptions/{subscriptionId}/pending-attempt-check` returns 200 with `{ subscriptionId, outcome }`: `OPEN` (the stored checkout still works), `CLOSED` (the provider had cancelled the attempt, now `CHARGE_DECLINED`) `PROCESSING` (authorized, or with a charge being settled) or `CHANGED` (closed another way). An unknown subscription or one owned by another person returns 404 `NOT_FOUND`. A provider read that fails returns 503 `SERVICE_UNAVAILABLE` with `reason: PROVIDER_UNAVAILABLE`, and writes nothing.

## Action 14 rejections (B5.3)

`POST /api/v1/admin/billing-refunds/external` (ACC:14, RF4) answers every typed rejection of `settleExternalRefund` with its `reason`. The mapping lives in `src/routes/billing-refund/admin/settle-external.ts` as an exhaustive `Record` over `SETTLE_EXTERNAL_REFUND_REJECTIONS`, so a new service reason without an entry breaks the typecheck.

| `reason` | Status | `error.code` |
|---|---|---|
| `REFUND_AMOUNT_INVALID` | 422 | `VALIDATION_ERROR` |
| `EXTERNAL_REFERENCE_INVALID` | 422 | `VALIDATION_ERROR` |
| `REFUND_EXCEEDS_BALANCE` | 422 | `VALIDATION_ERROR` |
| `MANUAL_PAYMENT_SCOPE_REQUIRED` | 422 | `VALIDATION_ERROR` |
| `MANUAL_PAYMENT_SCOPE_NOT_ALLOWED` | 422 | `VALIDATION_ERROR` |
| `REFUND_SOURCE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `REFUND_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `PAYMENT_NOT_REFUNDABLE` | 409 | `ALREADY_EXISTS` |
| `REQUESTED_AMOUNT_MISMATCH` | 409 | `ALREADY_EXISTS` |
| `OPEN_REQUESTS_AMBIGUOUS` | 409 | `ALREADY_EXISTS` |
| `REFUND_NOT_OPEN` | 409 | `ALREADY_EXISTS` |
| `REFUND_STATE_CHANGED` | 409 | `ALREADY_EXISTS` |
| `EXTERNAL_REFERENCE_ALREADY_SETTLED` | 409 | `ALREADY_EXISTS` |
| `RETAINED_PAYMENT_SUCCESSION_OPEN` | 409 | `ALREADY_EXISTS` |

`RETAINED_PAYMENT_SUCCESSION_OPEN` comes from the retained-payment gate (GUARD:G-R1-D, AC:B7:17, HOS-1561): the payment is retained by `S19` and the succession that retains it is still open, so no refund is recorded until it closes. Its `reason` is not in `SETTLE_EXTERNAL_REFUND_REJECTIONS`; the route adds it to its own `Record`.

The `message` of `REQUESTED_AMOUNT_MISMATCH` carries the requested amount: it is what the action says before the person confirms (AC:B5:41). An empty or over-255 reference is normally a 400 from the request schema; `EXTERNAL_REFERENCE_INVALID` is the service's own check behind it.

`REFUND_NOT_OPEN` answers an `EXECUTED` or `CONFIRMED` `refundId`. A `FAILED` `refundId` is not an error: the settlement is a new `EXECUTED` row (RF4 from no row), and the `FAILED` row stays `FAILED`. A `CONFIRMED` refund closes through the remainder settlement below (RF3's transition), including one stuck on a provider call unanswered for more than 24 hours (HOS-2538).

`EXTERNAL_REFERENCE_ALREADY_SETTLED` answers a `PROVIDER_PANEL` reference that something of ours already cites: another row's panel reference, the provider id of a call, or the provider id a call kept after the provider rejected it post-acceptance (`REJECTED_AFTER_ACCEPTANCE`, HOS-2516). One rule for every citation, `readCitedProviderRefundIds` in `refund-call-tally.ts`, shared with the resend's binding (HOS-2517, HOS-2538).

The permission is the route's scope (`billing.settleExternal`); the subject, the system actor and `actor = subject` are decided inside the settlement transaction, so a 403 can come from either.

## Action 14 remainder settlement (HOS-2406)

`POST /api/v1/admin/billing-refunds/{refundId}/settle-remainder` records the remainder of a `CONFIRMED` refund the provider accepted only in part, once a person refunded the rest by hand from the provider panel. Since HOS-2538 it also closes a `CONFIRMED` refund whose only unanswered provider calls are older than 24 hours (`REFUND_CALL_RETRY_LIMIT_MS`, the same instant past which «Retry with MP» answers `REFUND_CALL_TOO_OLD_TO_RETRY`): the remainder is then whatever the accepted calls did not credit, the whole refund when none was accepted. The body is `{ amount, reference, note? }`: `amount` is the remainder in cents and `reference` is the panel refund id. On success the refund closes `EXECUTED` for its full amount (`executed_via = 'EXTERNAL'`, `external_channel = 'PROVIDER_PANEL'`, `settled_by` the person) through RF3's close path: the payment's hung mark attachments resolve with this refund, and P3/P4/P5 applies it. The route maps `settleRefundRemainder` rejections exhaustively in `src/routes/billing-refund/admin/settle-remainder.ts`. Checks run in this order: 401 authentication → 403 `billing.settleExternal` → 400 request shape → 404 missing refund → 403 step 3 in the service → 409 `REFUND_RETRY_IN_PROGRESS` (the claim) → the charge read → 409/422. The 404 and step 3 run in their own short transaction before the charge is read, so neither ever reaches the provider (HOS-2517); the main transaction checks both again under its locks.

**One claim with the retry (HOS-2538).** After 404 and 403, the settlement takes the SAME per-refund claim as «Retry with MP» (`withRefundCallClaim`, `refund-retry-claim.ts`: a session advisory lock on the refund id, no transaction held across provider I/O), and holds it across the charge read and the transaction. While a retry of the refund runs, its POST may be in flight: a retry that passed the 24-hour cutoff a moment earlier and a panel settlement a moment later would otherwise both refund. The one that comes second answers `REFUND_RETRY_IN_PROGRESS`; settle again once the retry has answered. Two settlements of one refund are single-flight too.

| `reason` | Status | `error.code` |
|---|---:|---|
| `REFUND_AMOUNT_INVALID` | 422 | `VALIDATION_ERROR` |
| `EXTERNAL_REFERENCE_INVALID` | 422 | `VALIDATION_ERROR` |
| `REMAINDER_AMOUNT_MISMATCH` | 422 | `VALIDATION_ERROR` |
| `REMAINDER_NOT_FOUND_AT_PROVIDER` | 422 | `VALIDATION_ERROR` |
| `UNCITED_PROVIDER_REFUND_ON_CHARGE` | 409 | `ALREADY_EXISTS` |
| `REFUND_NOT_FOUND` | 404 | `NOT_FOUND` |
| `REFUND_SOURCE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `REFUND_NOT_CONFIRMED` | 409 | `ALREADY_EXISTS` |
| `REFUND_CALL_UNANSWERED` | 409 | `ALREADY_EXISTS` |
| `OTHER_REFUND_CALL_UNANSWERED` | 409 | `ALREADY_EXISTS` |
| `REFUND_HAS_NO_ACCEPTED_CALL` | 409 | `ALREADY_EXISTS` |
| `ACCEPTED_PART_NOT_ACCREDITED` | 409 | `ALREADY_EXISTS` |
| `EXTERNAL_REFERENCE_ALREADY_SETTLED` | 409 | `ALREADY_EXISTS` |
| `REFUND_STATE_CHANGED` | 409 | `ALREADY_EXISTS` |
| `REFUND_RETRY_IN_PROGRESS` | 409 | `ALREADY_EXISTS` |

Accepted is not credited. Before its transaction the settlement reads the charge by id, as RF3 does (the read must be fresh for the act). `ACCEPTED_PART_NOT_ACCREDITED` answers a refund with an accepted call whose provider refund id the charge does not report as credited in the payment's currency: the accepted part never landed, so there is no remainder to record. `REMAINDER_NOT_FOUND_AT_PROVIDER` answers a `reference` that is not a credited provider refund on the same charge, in the payment's currency, for exactly `amount`. A provider read that fails propagates as an error, never as one of these reasons.

`REMAINDER_AMOUNT_MISMATCH` answers any `amount` other than the refund amount minus what the provider credited for the accepted calls (the amounts the charge read reports, not the amounts the calls asked for). Its `message` carries the amount owed, which is 0 for a refund the provider accepted in full (RF3 closes that one on its own). `REFUND_CALL_UNANSWERED` answers a refund with a call the provider has not answered that was sent 24 hours ago or less (`refund_call.created_at >= now - REFUND_CALL_RETRY_LIMIT_MS`, exactly 24 hours included), or that belongs to the retired order channel; retry it first with the provider call retry (HOS-2516, «Action 13 provider call retry»). One fresh call refuses the whole settlement. The boundary is the retry's, mirrored: the retry may post a call at exactly 24 hours and not after, this settlement takes it only after, so a call is never open to both a POST and a panel settlement. `OTHER_REFUND_CALL_UNANSWERED` (HOS-2517) answers while ANOTHER refund of the same payment has a call the provider has not answered (not completed, or completed without a provider refund id and not as a rejection). That call's provider refund may already be credited on the charge with no id written on our side, so citing it as this remainder would count the same money twice once `completeCall` or a resend writes the id. Every status counts, `FAILED` included: a chargeback can fail a refund with its call unanswered, and since the resend requires `CONFIRMED`, that payment's remainder can no longer be settled through this route (accepted: the payment already had a chargeback). What makes the check sound is order, not a lock: the call is committed before its provider I/O, and the charge is read before the transaction that runs the check, so any refund in the read belongs to a call the check sees. Otherwise, settle again once that refund's call is answered. `REFUND_HAS_NO_ACCEPTED_CALL` answers a refund with no accepted call and no stale unanswered call, including any manual payment refund: decline it, then use action 14 once it is `FAILED`.

**Stale calls (HOS-2538).** Checks inside the main transaction run in this order, after the payment and then the refund are locked `FOR UPDATE` (RF3's order): `REFUND_NOT_CONFIRMED` → `OTHER_REFUND_CALL_UNANSWERED` → `REFUND_CALL_UNANSWERED` → `REFUND_HAS_NO_ACCEPTED_CALL` → `ACCEPTED_PART_NOT_ACCREDITED` → `REMAINDER_AMOUNT_MISMATCH` → `EXTERNAL_REFERENCE_ALREADY_SETTLED` → `REMAINDER_NOT_FOUND_AT_PROVIDER` → `UNCITED_PROVIDER_REFUND_ON_CHARGE`. `UNCITED_PROVIDER_REFUND_ON_CHARGE` answers when the charge read shows a provider refund, not rejected, in the payment's currency, for the amount of a stale call, other than the cited `reference`, that nothing of ours cites: it may be the lost call, landed with its answer lost, and settling would leave that money uncounted. «Retry with MP» binds it (binding runs past 24 hours). The read happens before the transaction, so the HOS-2517 causal order makes this sound. On success every stale call is answered in the same transaction: `idempotency_key.completed_at` is set and `result` becomes `{ outcome: 'SETTLED_EXTERNALLY', code: 'SETTLED_EXTERNALLY', panelReference }`, with `refund_call.provider_refund_id` left NULL. Completed, the call is never resent (the resend replays only calls without `completed_at`); `completeCall` refuses to overwrite that answer, so no late answer binds a provider refund to it (a late answer that names a provider refund is money returned that nothing counts: it is logged with `capture: true` as `UncountedRefundAnswerError`, reason `ANSWER_FOR_SETTLED_EXTERNALLY_CALL`, a Sentry alert; the refunds runbook §8.4 handles it); the call tally reads it as answered, not accepted, so it does not block `OTHER_REFUND_CALL_UNANSWERED` for the payment's other refunds. Each mark is conditional on what the tally read; a call answered meanwhile rolls everything back with `REFUND_STATE_CHANGED`. The audit record carries `settlement: 'STALE_PROVIDER_CALL'` and the `settledStaleCallKeys`.

## Action 13 rejections (B6.1)

`POST /api/v1/admin/billing-refunds/{refundId}/confirm` (ACC:13, RF2) maps every typed rejection from `confirmRefund` in `src/routes/billing-refund/admin/confirm.ts`. The declared `billing.refund` permission is checked before request shape; the service checks the action, subject and source in its transaction.

| `reason` | Status | `error.code` |
|---|---:|---|
| `REFUND_NOT_FOUND` | 404 | `NOT_FOUND` |
| `REFUND_SOURCE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `REFUND_NOT_OPEN` | 409 | `ALREADY_EXISTS` |
| `REFUND_STATE_CHANGED` | 409 | `ALREADY_EXISTS` |
| `PAYMENT_NOT_REFUNDABLE` | 409 | `ALREADY_EXISTS` |
| `REFUND_SOURCE_NOT_PROVIDER_REFUNDABLE` (a manual payment, or an add-on payment whose instance was not bought on a payment page; the order refund channel was retired in HOS-2179 T-7) | 409 | `ALREADY_EXISTS` |
| `RETAINED_PAYMENT_SUCCESSION_OPEN` | 409 | `ALREADY_EXISTS` |
| `REFUND_EXCEEDS_BALANCE` | 422 | `VALIDATION_ERROR` |
| `REFUND_PAST_PROVIDER_WINDOW` | 422 | `VALIDATION_ERROR` |
| `REFUND_PROVIDER_ID_ALREADY_RECORDED` | 409 | `ALREADY_EXISTS` |

Provider results are not rejections: confirmation returns 200 with an `outcome` describing the result. A missing or non-`true` `confirmed` field is a 400 shape error (`VALIDATION_ERROR`).
`NOT_ACCEPTED_KEPT_CONFIRMED`, `PROVIDER_REJECTED_KEPT_CONFIRMED`, and `AWAITING_PROVIDER_ANSWER` return 200 and leave the refund `CONFIRMED`.
`PROVIDER_REJECTED_FAILED` returns 200 with `status: 'FAILED'`.
An expired confirmation answers `REFUND_PAST_PROVIDER_WINDOW` before a provider call.

## Action 13 provider call retry (HOS-2516)

`POST /api/v1/admin/billing-refunds/{refundId}/retry-provider-calls` («Retry with MP») requires `{ "confirmed": true }`. For every provider call of a `CONFIRMED` payment refund that the provider left unanswered (timeout, 5xx or an empty body, which leave `AWAITING_PROVIDER_ANSWER`), it first reads the charge. Exactly one provider refund for the call's amount that nothing of ours cites (no refund's panel reference, no other call's id) means the lost call landed: the call is bound to it and NOT posted again (`FOUND_AT_PROVIDER`). Several such refunds post nothing and raise the ambiguity alert. So does any such refund while ANOTHER refund of the same payment has a call the provider has not answered (`OTHER_REFUND_CALL_UNANSWERED`, the HOS-2517 risk from the resend side): that refund may be the other call's, and the charge read does not carry the refund's reference to tell them apart. The same rule guards an answer without an id. The check runs after the charge read, so it sees every call whose refund the read can show (`persistCall` commits before the provider I/O); no payment lock is needed. Only when none matches is the call posted again, under its ORIGINAL idempotency key and with its original amount. The read comes first because how long the provider remembers the key is not measured (matrix row `EX-73`). A `CONFIRMED` refund with nothing unanswered and every call accepted only runs RF3 again (accepted but not yet accredited). It continues action 13, so it takes `billing.refund` and is decided on the payer as subject. The route maps `retryRefundProviderCalls` rejections exhaustively in `src/routes/billing-refund/admin/retry-provider-calls.ts`. Checks run in this order: 401 authentication → 403 `billing.refund` permission → 400 request shape → 404 missing refund or source → 403 step 3 in the service → 409 `REFUND_RETRY_IN_PROGRESS` (the single-flight claim, taken only after 404 and 403) → the business 409/422 below, checked again inside the claim → the charge read → 409 `REFUND_CALL_TOO_OLD_TO_RETRY`, only when the decision is to post again. Every rejection answers before any POST and before any write; only `REFUND_CALL_TOO_OLD_TO_RETRY` comes after a provider read.

| `reason` | Status | `error.code` |
|---|---:|---|
| `REFUND_NOT_FOUND` | 404 | `NOT_FOUND` |
| `REFUND_SOURCE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `REFUND_NOT_CONFIRMED` | 409 | `ALREADY_EXISTS` |
| `REFUND_SOURCE_NOT_PROVIDER_REFUNDABLE` (a manual payment refund: it has no provider call) | 409 | `ALREADY_EXISTS` |
| `REFUND_HAS_NO_UNANSWERED_CALL` (nothing unanswered and not every call accepted, so RF3 has nothing to re-check; a call of the retired order channel never counts) | 409 | `ALREADY_EXISTS` |
| `REFUND_PAST_PROVIDER_WINDOW` | 422 | `VALIDATION_ERROR` |
| `REFUND_STATE_CHANGED` (the refund stopped being `CONFIRMED` between the check and the resend) | 409 | `ALREADY_EXISTS` |
| `REFUND_CALL_TOO_OLD_TO_RETRY` (after the charge read: an unanswered call sent more than 24 hours ago would have to be posted again, because the read shows no refund to bind it to; nothing is posted or written; check the provider panel and settle the refund with the remainder settlement, «Action 14 remainder settlement») | 409 | `ALREADY_EXISTS` |
| `REFUND_RETRY_IN_PROGRESS` (another retry of the same refund is running: a per-refund session advisory lock, taken before the checks and held without a transaction across the provider I/O) | 409 | `ALREADY_EXISTS` |

Provider answers are not rejections: the route returns 200 with `{ refundId, status, calls, execution }`, one `calls` entry per unanswered key with `SENT` (posted again and accepted), `FOUND_AT_PROVIDER` (bound from the charge read, not posted), `AWAITING_PROVIDER_ANSWER` (still no answer; retry later), `PROVIDER_KEY_CONFLICT` (the provider refused the key as reused; follow the refunds runbook) or `PROVIDER_REJECTED_FAILED` (the provider rejected the call; the refund fails, RF5, `status: "FAILED"`).

When every call ends `SENT` or `FOUND_AT_PROVIDER`, or the retry only re-checks accepted calls (`calls: []`), RF3 runs at once and its outcome is `execution`; otherwise `execution` is `null`. RF3 does not wait for a provider notice because, when the first answer was lost, the provider already sent its notice and RF3 ran on it while the call was still unanswered: no further notice may come. Accepted is not accredited: RF3 reads the charge and closes the refund `EXECUTED` only when that read reports this refund's provider ids accredited for its exact amount; otherwise the refund stays `CONFIRMED` (`execution: "NOT_ACCREDITED_KEPT_CONFIRMED"`) and the next notice, or another retry, executes it. A failed RF3 read leaves `execution: null` and the refund `CONFIRMED` with every call answered.

`REFUND_PAST_PROVIDER_WINDOW` refuses a retry more than 180 days after the charge: there the provider refuses every refund call, so a refusal would not tell whether the lost call moved money, and failing the refund on it could hide a refund that did leave. The refunds runbook (§7, case b) covers that case by hand.

`REFUND_CALL_TOO_OLD_TO_RETRY` (owner decision on #4643, narrowed by the review) guards only the POST. The charge is read for every unanswered call first, writing nothing; binding a refund found there (`FOUND_AT_PROVIDER`), the accepted-then-rejected check and RF3 run whatever the call's age. Only when some call would have to be posted again and its `refund_call.created_at` (written from the injected clock right before the POST) is more than 24 hours old is the whole retry refused, before any write, alert or POST. The limit exists because a provider read that lags behind a refund it made, together with a forgotten key, could post a second refund, and how long the key lives is not measured (`EX-73`); it (`REFUND_CALL_RETRY_LIMIT_MS`) can be relaxed once `EX-73` is measured. After it, the exit is action 14's remainder settlement (HOS-2538, «Action 14 remainder settlement»): the person checks the provider panel, refunds by hand whatever is still owed and records that panel refund, which closes the refund and answers the stale call `SETTLED_EXTERNALLY`. No direct database write is needed any more for this case. The 180-day check stays, checked before the claim's work: a call sent on day 179 and retried on day 180 is inside 24 hours and still past the window, and the two refusals send the operator to different runbook cases.

An accepted call whose provider refund the charge read now reports `rejected` or `cancelled` (owner decision on #4643; matrix row `EX-74`) is recorded as a provider rejection before RF3 runs: its `provider_refund_id` is cleared and its stored result becomes `REJECTED` with code `REJECTED_AFTER_ACCEPTANCE`, keeping the provider id in the result. With no accepted or unanswered call left the refund fails (RF5, `status: "FAILED"`, `execution: null`), the same path as an answered rejection; with another accepted call left it stays `CONFIRMED` and the remainder settlement applies. A refund merely not accredited yet is never read as rejected. No new refund state: from `FAILED` the existing paths apply (RF4, action 14).

## Action 13 decline (B6.2)

`POST /api/v1/admin/billing-refunds/{refundId}/decline` (ACC:13, RF5) requires `{ "declined": true }`. Checks run in this order: 401 authentication → 403 `billing.refund` permission → 400 request shape → 404 missing refund or source → 409 state or provider-call conflict. A successful refusal returns 200 with `{ refundId, status: "FAILED" }` and leaves the payment unchanged.

| `reason` | Status | `error.code` |
|---|---:|---|
| `REFUND_NOT_FOUND` | 404 | `NOT_FOUND` |
| `REFUND_SOURCE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `REFUND_NOT_OPEN` | 409 | `ALREADY_EXISTS` |
| `REFUND_STATE_CHANGED` | 409 | `ALREADY_EXISTS` |
| `REFUND_HAS_PROVIDER_CALLS` | 409 | `ALREADY_EXISTS` |
| `REFUND_CLOSES_HELD_CHARGE` | 409 | `ALREADY_EXISTS` |

`REFUND_CLOSES_HELD_CHARGE` refuses to decline the refund a page-charge mark proposes (`MARK_PROPOSAL` on a payment held by `DIVERGENCIA_DE_MONTO`, `COBRO_DUPLICADO` or `ORDEN_PAGADA_SIN_INSTANCIA` of a one-time addon, HOS-2179 D1) while it is `REQUESTED`, or `CONFIRMED` with a provider call that was accepted or is still unanswered. That money closes when the confirmed refund (action 13) executes, when a chargeback resolves it, or through action 14, which closes the `REQUESTED` proposal (for example past the provider's window) or answers it once it is `FAILED`; `/external` never answers a `CONFIRMED` refund (a `CONFIRMED` refund the provider accepted only in part closes through the remainder settlement, HOS-2406). A `CONFIRMED` proposal with no such call (the charge read answered UNAVAILABLE before any call) can be declined, so action 14 can answer it. The refusal runs after the 403 check, so a person without permission still gets 403.

Declining any `CONFIRMED` refund returns `warning: "VERIFY_NO_PROVIDER_REFUND"` beside `status: "FAILED"`: check the provider's panel that no refund left before refunding by hand. Our own calls are persisted before they are sent, so a call-less `CONFIRMED` never reached the provider through this API; the warning covers a refund made from the panel.

`GET /api/v1/admin/billing-refunds/proposed` (HOS-2400) feeds the screen that confirms or declines these refunds. It lists `MARK_PROPOSAL` refunds that are `REQUESTED`, or `CONFIRMED` with no accepted or unanswered provider call (`refundHasLiveProviderCalls` is false, the predicate decline uses), oldest first, each with the marks that hang its payment and a `closesHeldCharge` flag that is true exactly when decline would answer `REFUND_CLOSES_HELD_CHARGE`. It is read-only and takes the same `billing.refund` permission as the actions it feeds. Checks run in this order: 401 authentication → 403 `billing.refund` permission → 400 pagination (`page` ≥ 1, `pageSize` 1 to 100). It has no 404 and no 409: an empty list is a 200.

`GET /api/v1/admin/billing-refunds/stuck` (HOS-2560) lists the refunds that list leaves out: `CONFIRMED` refunds with a provider call the provider accepted or never answered (`hasLiveProviderCallSql`), oldest first, each with its unanswered call count, its oldest unanswered call, its accepted amount and an advisory `suggestedAction` (`RETRY`, `SETTLE_REMAINDER`, or null when neither action takes it now); both actions revalidate on their own. It is read-only and takes `billing.refund`, the permission of «Retry with MP». Checks run in this order: 401 authentication → 403 `billing.refund` permission → 400 pagination (`page` ≥ 1, `pageSize` 1 to 100). It has no 404 and no 409: an empty list is a 200.

`GET /api/v1/admin/billing-refunds/stuck/{refundId}` (HOS-4608) reads one refund of that list by its id, with the same shape, so whoever operates a refund by id sees whose it is before confirming. Checks run in this order: 401 authentication → 403 `billing.refund` permission → 400 `refundId` that is not a UUID → 404 `NOT_FOUND` with `reason: REFUND_NOT_FOUND` → 409 `ALREADY_EXISTS` with `reason: REFUND_NOT_STUCK` when the refund exists but that list would leave it out. A failed read of the names is a 500, never one of those two.

## Action 14 charge settlement rejections (B5.9)

`POST /api/v1/admin/billing-refunds/external-charge` settles an approved provider charge that was never recorded (ACC:14, motive 19). The route maps `settleExternalCharge` rejections exhaustively in `src/routes/billing-refund/admin/settle-external-charge.ts`.

| `reason` | Status | `error.code` |
|---|---:|---|
| `CHARGE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `CHARGE_NOT_LINKED` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `CHARGE_NOT_SETTLEABLE` | 422 | `VALIDATION_ERROR` |
| `CHARGE_NOT_APPROVED` | 409 | `ALREADY_EXISTS` |
| `CHARGE_ALREADY_RECORDED` | 409 | `ALREADY_EXISTS` |

`CHARGE_NOT_FOUND` is only the provider's typed “does not exist” result; any other read error is a 500. The 403 may come from the factory permission check or the service (system actor or actor equal to subject).

## Permanent grant rejections (B9a.2, ACC:2)

`POST /api/v1/admin/billing-permanent-grants`,
`POST /api/v1/admin/billing-permanent-grants/{permanentGrantId}/anchors` and
`POST /api/v1/admin/billing-permanent-grants/{permanentGrantId}/revocation`,
`POST /api/v1/admin/billing-permanent-grants/preview`,
`POST /api/v1/admin/billing-permanent-grants/{permanentGrantId}/anchors/preview`,
`GET /api/v1/admin/billing-permanent-grants/{permanentGrantId}/revocation` and
`GET /api/v1/admin/billing-permanent-grants/by-beneficiary/{userId}` answer
typed rejections with their `reason`. The mapping lives in
`src/routes/billing-permanent-grant/admin/rejections.ts` as an exhaustive
`Record<PermanentGrantRejection, ...>`, so a new service reason without an entry
breaks the typecheck.

The three previews reject for the same reasons, in the same order, as their corresponding acts (including 403 from the service when the actor is the beneficiary); the live-grant read only rejects for permission (besides request-shape validation), so a permitted beneficiary can read their grant, and all four routes write nothing.

| `reason` | Status | `error.code` |
|---|---:|---|
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `PERMANENT_GRANT_NOT_FOUND` | 404 | `NOT_FOUND` |
| `PERMANENT_GRANT_NOT_LIVE` | 422 | `VALIDATION_ERROR` |
| `PERMANENT_GRANT_VERTICAL_ALREADY_ANCHORED` | 409 | `ALREADY_EXISTS` |
| `PERMANENT_GRANT_ALREADY_LIVE` | 409 | `ALREADY_EXISTS` |
| `PERMANENT_GRANT_REFERENCE_NOT_FOUND` | 422 | `VALIDATION_ERROR` |
| `PERMANENT_GRANT_FLOOR_NOT_CURRENT` | 422 | `VALIDATION_ERROR` |
| `PRIVATE_PLAN_VERSION_NOT_ALLOWED` | 422 | `VALIDATION_ERROR` |
| `PERMANENT_GRANT_LISTING_SOFT_DELETED` | 409 | `ALREADY_EXISTS` |
| `PERMANENT_GRANT_VERTICAL_IN_AGREEMENT` | 409 | `ALREADY_EXISTS` |
| `INVALID_PERMANENT_GRANT_INPUT` | 422 | `VALIDATION_ERROR` |

The floor is validated before writing: missing reference, then private visibility,
then `políticaDePlan(v).vigente`. A PRIVATE floor is refused by grant and anchor
acts and their previews with the status, code and reason above.

The permission is the route scope (`billing.grantComplimentary`); the service
decides the action permission, subject, system actor and `actor = subject`, so a
403 can come from the route or the service.

Revoking checks its rejections in this order: 401 without a session, 403 from the
route permission (before reading the grant, so a missing id is still 403), 400 for
a bad path UUID, a blank reason or an extra body key, 404 for a missing grant, 403
from the service for the beneficiary or a system actor, then 422
`PERMANENT_GRANT_NOT_LIVE` for an already revoked grant, then 409
`PERMANENT_GRANT_LISTING_SOFT_DELETED` when an addon titled by the grant targets
a soft-deleted listing (legacy data; nothing is revoked). The mapping table above
is exhaustive.

## Cancelling an addon whose listing is soft-deleted (HOS-2128)

Any act that cancels addons (A5: the owner withdrawal, the orphanhood run by a
subscription cancellation or revocation, S12) answers 409 `ALREADY_EXISTS` with
`reason: ADDON_LISTING_SOFT_DELETED` when a LISTING-scoped addon targets a listing
that no longer resolves (legacy data). Nothing is cancelled: the act's transaction
rolls back. It is never a 500.

Check order on the owner withdrawal: 401, then 404 (not the owner's instance),
then 409 `ADDON_NOT_WITHDRAWABLE`, then 409 `ADDON_LISTING_SOFT_DELETED`. The
admin and self cancellation routes run their own 401, 403, 404 and state checks
first; the listing check happens last, inside the transaction.

In the S12 cron the row is counted as failed and the others go on. A
`CANCEL_SCHEDULED` row blocked this way stays blocked on every run, and the service
is never cut, until the legacy data is fixed (or the listing restored). It is
detected from the run result (`rows[].error`, `failed` counters) and from the
`logger.error` line `S12 failed on a principal; retried next run` (or `...on a
complement...`). Any state of the addon blocks the row, because the candidate scan
reads the listing before looking at the addon state.

## Actions 3 and 4 manual payment rejections

`GET` previews and `POST` acts at `/api/v1/admin/billing-subscription/{subscriptionId}/manual-payments/{manualPaymentId}/register` (ACC:3, MP1) and `/declare-unpaid` (ACC:4, MP2) require their own action permissions. A caller without that permission receives 403 from the route factory. Invalid UUIDs and a `proofRef` outside 1–500 characters receive 400. An installment belonging to another subscription is 404. The service rechecks the administrative action inside its transaction.

| `reason` | Status | `error.code` |
|---|---:|---|
| `SUBSCRIPTION_NOT_FOUND` | 404 | `NOT_FOUND` |
| `MANUAL_PAYMENT_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `MANUAL_PAYMENT_NOT_AWAITING` | 409 | `ALREADY_EXISTS` |
| `MANUAL_PAYMENT_NOT_IN_GRACE` | 409 | `ALREADY_EXISTS` |
| `MANUAL_PAYMENT_STATE_NOT_ALLOWED` | 409 | `ALREADY_EXISTS` |
| `MANUAL_PAYMENT_COVERAGE_CONFLICT` | 409 | `ALREADY_EXISTS` |
| `SUCCESSION_IN_PROGRESS` | 409 | `ALREADY_EXISTS` |
| `RETAINED_PAYMENT` | 409 | `ALREADY_EXISTS` |
| `LOST_RACE` | 409 | `ALREADY_EXISTS` |
| `MANUAL_PAYMENT_NOT_MANUAL` | 422 | `VALIDATION_ERROR` |
| `MANUAL_PAYMENT_CONDITION_FAILED` | 422 | `VALIDATION_ERROR` |

`GET /api/v1/admin/billing-subscription/{subscriptionId}/manual-payments` requires `BILLING_SUBSCRIPTION_INSPECT`, lists that subscription's installments, and returns 404 for an unknown subscription. Both previews write no billing state.

### Action 3: late and unallocated manual payments (MP4 and MP6)

`GET` previews and `POST` acts at `/api/v1/admin/billing-subscription/{subscriptionId}/manual-payments/{manualPaymentId}/register-late` (MP4) and `/manual-payments/unallocated` (MP6) require `BILLING_REGISTER_MANUAL_PAYMENT`. The route factory returns 403 without it. Invalid UUIDs and a `proofRef` outside 1–500 characters return 400. Both previews use the same business evaluation as their acts and write no billing state.

| `reason` | Status | `error.code` |
|---|---:|---|
| `SUBSCRIPTION_NOT_FOUND`, `MANUAL_PAYMENT_NOT_FOUND` (including an installment of another subscription) | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `MANUAL_PAYMENT_NOT_DECLARED_UNPAID`, `MANUAL_PAYMENT_NOT_SUSPENDED`, `MANUAL_PAYMENT_COVERAGE_CONFLICT`, `RETAINED_PAYMENT`, `LOST_RACE`, `MANUAL_PAYMENT_OPEN_INSTALLMENT` | 409 | `ALREADY_EXISTS` |
| `MANUAL_PAYMENT_NOT_MANUAL`, `MANUAL_PAYMENT_CONDITION_FAILED`, `MANUAL_PAYMENT_NO_PERIOD`, `MANUAL_PAYMENT_PERIOD_NOT_COVERED`, `MANUAL_PAYMENT_NOT_ALLOCATABLE` | 422 | `VALIDATION_ERROR` |

MP4 returns its S7 or S19 effect, period and optional reimputation. MP6 returns the new manual payment, its period and the S14 mark. A second transfer on a covered period opens reason 20; a transfer after cancellation or abandonment with a declared unpaid installment opens reason 2.

## Action 8 revocation rejections (B5, S36)

`GET` and `POST /api/v1/admin/billing-subscription/{subscriptionId}/revocation` (ACC:8 with reason revocation, S36; HOS-1543) answer every typed rejection of `previewSubscriptionRevocation` and `revokeSubscription` with its `reason`. The preview rejects with the same reasons as the act and writes nothing. The mapping lives in `src/routes/billing-subscription/admin/revocation.ts` as an exhaustive `Record` over `REVOKE_SUBSCRIPTION_REJECTIONS`, so a new service reason without an entry breaks the typecheck.

| `reason` | Status | `error.code` |
|---|---|---|
| `SUBSCRIPTION_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `REVOCATION_NOT_PRINCIPAL` | 409 | `ALREADY_EXISTS` |
| `REVOCATION_STATE_NOT_ALLOWED` | 409 | `ALREADY_EXISTS` |
| `REVOCATION_PAYMENT_CHANGED` | 409 | `ALREADY_EXISTS` |
| `REVOCATION_STATE_CHANGED` | 409 | `ALREADY_EXISTS` |
| `PAYMENT_NOT_REFUNDABLE` | 409 | `ALREADY_EXISTS` |
| `REVOCATION_NO_CREDITED_PAYMENT` | 422 | `VALIDATION_ERROR` |
| `REVOCATION_WINDOW_CLOSED` | 422 | `VALIDATION_ERROR` |
| `REVOCATION_AMOUNT_UNAVAILABLE` | 422 | `VALIDATION_ERROR` |
| `REFUND_EXCEEDS_BALANCE` | 422 | `VALIDATION_ERROR` |
| `REFUND_AMOUNT_INVALID` | 422 | `VALIDATION_ERROR` |

A non-uuid `subscriptionId`, or a body without a uuid `expectedPaymentId`, with an extra key, or with an empty or over-2000 `note`, is a 400 from the request schema. `REVOCATION_PAYMENT_CHANGED` means the last credited payment is no longer the one the preview showed: the person confirms again. A second revocation of the same row is `REVOCATION_STATE_NOT_ALLOWED` (it is already `CANCELLED`); `REVOCATION_STATE_CHANGED` is a concurrent act that moved the row while this one held it. `REFUND_EXCEEDS_BALANCE` is a payment whose open or executed refunds already claim its whole balance: nothing is cancelled.

The permission is the route's scope (`billing.cancelSubscription`); the subject, the system actor and `actor = subject` are decided inside the revocation transaction, so a 403 can come from either. The row is read before the subject, so a missing subscription answers 404 to an actor holding the permission, as in action 14.

## Open refund requests of a subscription (HOS-1711)

`GET /api/v1/admin/billing-subscription/{subscriptionId}/open-refunds` requires
`BILLING_SUBSCRIPTION_INSPECT` at the route factory. Rejections follow this
order: 401 unauthenticated, 403 without permission, 400 for a malformed
`subscriptionId`, and 404 `NOT_FOUND` for an unknown subscription. The read is
read-only and lists only `REQUESTED` refund requests attached to payments of
that subscription; requests for complements and one-time add-ons are excluded.

## Administrative subscription browse reads (HOS-2081)

`GET /api/v1/admin/billing-subscription` lists subscriptions for support and
`GET /api/v1/admin/billing-subscription/{subscriptionId}/overview` reads one
detail. Both require `BILLING_SUBSCRIPTION_INSPECT` at the route factory and
answer 401 unauthenticated, 403 without the permission, 400 for a malformed
`subscriptionId` or query (an unknown key such as `limit`, a `pageSize` above
100, or an unknown status), and 404 `NOT_FOUND` for an unknown subscription.
The list rejects unknown query parameters and paginates with `page` and
`pageSize` (never `limit`). Both reads are read-only, audit `BILLING_READ`, and
search matches the owner's `users.email`/`displayName` or a subscription/user
UUID; it never matches `declared_payer_email`.

## Self-service cancellation (B13a.1, HOS-1617)

`GET /api/v1/protected/billing-subscription/` lists the caller's principal subscriptions.
The list also returns `deferredCourtesies` for AC:B13a:8 (HOS-1620); this adds no new rejections.
`GET /api/v1/protected/billing-subscription/{subscriptionId}/cancellation-preview` previews the cancellation, and
`POST /api/v1/protected/billing-subscription/{subscriptionId}/cancellation` performs it. Both resource routes are owner-only: another person's subscription is
404, including for staff holding `billing.cancelSubscription`, because these routes are in the protected tier.
The POST declares `CLOSE_ACCOUNT` for the unverified-email step; both GET routes declare `READ_OWN`. The preview also declares `BILLING_VIEW_OWN` at the route factory, before input-shape validation.

| Rejection | Status | `error.code` |
|---|---:|---|
| `SUBSCRIPTION_NOT_FOUND` | 404 | `NOT_FOUND` |
| `CANCELLATION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `CANCELLATION_NOT_PRINCIPAL` | 409 | `ALREADY_EXISTS` |
| `CANCELLATION_STATE_NOT_ALLOWED` | 409 | `ALREADY_EXISTS` |
| `CANCELLATION_STATUS_CHANGED` | 409 | `ALREADY_EXISTS` |

The POST body may carry `expectedStatus`, the status the person confirmed over. If the subscription has another one,
before or under the lock, nothing is cancelled and the answer is `CANCELLATION_STATUS_CHANGED` with
`details.currentStatus`. Without the field the cancellation applies to whatever status it finds.

States without self-service cancellation at this cut, including `PAUSED` and `PENDING_AUTHORIZATION`, answer
409 `ALREADY_EXISTS` with `CANCELLATION_STATE_NOT_ALLOWED`.

## Action 8 cancellation without refund (B13a, HOS-1696)

`GET` and `POST /api/v1/admin/billing-subscription/{subscriptionId}/cancellation` preview and execute action 8 without a refund. Both require `billing.cancelSubscription` as the route scope. Rejections follow this order: 401 unauthenticated, 403 without route permission, 400 malformed params or body, 404 `SUBSCRIPTION_NOT_FOUND`, 403 `ADMINISTRATIVE_ACTION_FORBIDDEN` when actor equals subject (case-insensitively), then 409 state, principal, or confirmation conflict.

| `reason` | Status | `error.code` |
|---|---:|---|
| `SUBSCRIPTION_NOT_FOUND` | 404 | `NOT_FOUND` |
| `CANCELLATION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `CANCELLATION_NOT_PRINCIPAL` | 409 | `ALREADY_EXISTS` |
| `CANCELLATION_STATE_NOT_ALLOWED` | 409 | `ALREADY_EXISTS` |
| `CANCELLATION_ORIGIN_CHANGED` | 409 | `ALREADY_EXISTS` |

`ACTIVE` and `CANCEL_SCHEDULED` use S11; `SUSPENDED` uses S23; `GRACE_PERIOD` uses S24. `CANCELLED` is idempotently handled by the direct cancellation act. `PAUSED`, `PENDING_AUTHORIZATION`, `ABANDONED`, and `CHARGE_DECLINED` do not admit this action. `CANCELLATION_ORIGIN_CHANGED` means the confirmation no longer describes the current subscription; review it again before confirming. This route issues no refund; use the S36 revocation route when a refund is intended.

## Actionable reconciliation list (B13a.4, HOS-1620)

`GET /api/v1/admin/billing-reconciliation/marks` lists open marks; `GET
/api/v1/admin/billing-reconciliation/marks/{markId}/events` reads the critical
events for a mark. Both require `BILLING_SUBSCRIPTION_INSPECT` at the route
factory. Rejections follow the standard order: 401 unauthenticated, 403 without
permission, 400 for malformed pagination or `markId`, and 404 `NOT_FOUND` for
an unknown mark. The list is read-only: it neither writes nor executes a
proposal (DEC-RF-002).

## Action 7: lift one reconciliation mark (B13a, HOS-1697)

`POST /api/v1/admin/billing-reconciliation/marks/{markId}/lift` performs ACC:7 (S15). The route maps service rejections with an exhaustive `Record` in `src/routes/billing-reconciliation/admin/lift-mark.ts`, keyed by `LIFT_RECONCILIATION_MARK_REJECTIONS` from `@repo/service-core`.

| Service rejection | Status | `error.code` |
|---|---:|---|
| `MARK_NOT_FOUND` | 404 | `NOT_FOUND` |
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `MARK_ALREADY_LIFTED` | 409 | `ALREADY_EXISTS` |
| `MARK_VERSION_CONFLICT` | 409 | `ALREADY_EXISTS` |
| `MARK_HAS_UNRESOLVED_PAYMENTS` | 409 | `ALREADY_EXISTS` |
| `MARK_CLOSES_ONLY_BY_REFUND` | 409 | `ALREADY_EXISTS` |
| `MARK_PAYMENT_NOT_HUNG` | 422 | `VALIDATION_ERROR` |
| `CHARGEBACK_OUTCOME_REQUIRED` | 422 | `VALIDATION_ERROR` |
| `CHARGEBACK_OUTCOME_NOT_ALLOWED` | 422 | `VALIDATION_ERROR` |

A non-uuid `markId`, a body without an integer `expectedVersion` ≥ 1, an extra key, a repeated payment pair, or an empty or over-2000-character note is a 400 from the schema. The mark is read before the subject, so an unknown mark is 404 for an actor with the permission, as in actions 8 and 14; 403 can come from the route factory (permission) or the service (system actor, actor = subject). `MARK_HAS_UNRESOLVED_PAYMENTS` is a hung payment attached to the mark, unresolved, and not named in the request; `MARK_PAYMENT_NOT_HUNG` is a named payment that is not an unresolved hung payment on that mark; `MARK_VERSION_CONFLICT` means the mark changed since the person read it (for example, a new hung payment arrived): reread and confirm again. `MARK_CLOSES_ONLY_BY_REFUND` is a request that names payments to resolve without refund on a page-charge mark of a one-time addon (`DIVERGENCIA_DE_MONTO`, `COBRO_DUPLICADO`, `ORDEN_PAGADA_SIN_INSTANCIA`): since HOS-2179 D1 that mark holds the charge's own payment, which closes only through a refund (owner decision, option 3). It can be lifted once the refund settles that payment (or a chargeback resolves it); the list marks it with `liftRequiresRefund: true` until then. `CHARGEBACK_OUTCOME_REQUIRED` is a `CONTRACARGO` mark lifted without `chargebackOutcome` (`UPHELD`: the chargeback stands; `REVERSED`: the bank reversed it in Hospeda's favour), and `CHARGEBACK_OUTCOME_NOT_ALLOWED` is an outcome sent for any other reason (HOS-2780 D-6). Both are 422 business rules, like `MARK_PAYMENT_NOT_HUNG`: the body shape is valid and whether an outcome is required depends on the stored mark's reason, so the service answers it right after reading the mark, before the lifted, payment and version checks. An outcome outside those two values is a 400 from the schema. No rejection writes anything.

## Deleting, banning and demoting a privileged account (HOS-4437)

`DELETE /api/v1/admin/users/{id}` follows the same rule as `POST .../{id}/ban`. After
permission (403), shape (400) and existence (404, also for an account already deleted):

| Situation | Status | `error.code` | `error.reason` |
|---|---|---|---|
| Target = actor | **422** | `VALIDATION_ERROR` | `CANNOT_DELETE_SELF` / `CANNOT_BAN_SELF` |
| Target holds `USER_BLOCK` or `USER_BLOCK_PRIVILEGED` and the actor lacks `USER_BLOCK_PRIVILEGED` | **403** | `FORBIDDEN` | `TARGET_REQUIRES_USER_BLOCK_PRIVILEGED` |
| Target holds a permission reserved to SUPER_ADMIN (`SUPER_ADMIN_ONLY_PERMISSIONS`, `@repo/schemas`) that the actor lacks (HOS-4498) | **403** | `FORBIDDEN` | `SUBJECT_OUTRANKS_ACTOR` |
| Target is the last active SUPER_ADMIN | **422** | `VALIDATION_ERROR` | `CANNOT_DELETE_LAST_SUPER_ADMIN` / `CANNOT_BAN_LAST_SUPER_ADMIN` |

`DELETE /api/v1/admin/users/{id}/roles/SUPER_ADMIN` on that same account answers **400**
`VALIDATION_ERROR` with `LAST_SUPER_ADMIN_REVOKE`, next to the `LAST_ROLE_REVOKE` of the
same endpoint. Active means not deleted and not under an active ban. The four operations
(the fourth is action 24, below) count inside their transaction with the same row lock
(`packages/service-core/src/services/user/user.last-super-admin.ts`), so two simultaneous
requests cannot leave the panel without a SUPER_ADMIN. `users.lifecycle_state` is not part
of the rule: it does not decide who can sign in.

`POST /api/v1/admin/users/{id}/restore` applies the two 403 rows of the table, right after
existence (404): a deleted account keeps its roles, so restoring a privileged one gives
that power back. `PUT` and `PATCH` on `/api/v1/admin/users/{id}` and
`/api/v1/protected/users/{id}`, `POST .../{id}/unban` and `PUT .../{id}/internal-account`
apply them too; editing or marking your own account does not. One function decides for all
of them (`assertCanActOnPrivilegedTarget`,
`packages/service-core/src/services/user/user.privileged-target.ts`).

The third row compares only the reserved permissions, unlike action 24 (below), which
compares all of them: an ADMIN edits a HOST or a CLIENT_MANAGER, and is refused when that
person was also granted, say, `ACCOUNT_ACT_AS`.

## A closed account does not come back (HOS-4501)

Action 24 (below) and the removal of an account nobody claimed replace its mailbox and
delete its credentials for good. After permission, shape, existence and the
privileged-target rule, these answer **409** `ALREADY_EXISTS` with
`error.reason: ACCOUNT_CLOSED`, and write nothing:

- `POST /api/v1/admin/users/{id}/restore`;
- `PUT` and `PATCH /api/v1/admin/users/{id}` with an `email` other than the current one.

What decides is what the closure wrote (the `account.closed_on_request` event, or the
pseudonym of that account), read by `accountClosureModel.isClosed`. An account deleted
any other way is still restored.

## Action 24 (V8a.3, HOS-1494)

`GET` and `POST /api/v1/admin/users/{id}/close-on-request`: administrative
action 24, close an account at its owner's request (ACC:24). Both share path and
permission (`USER_CLOSE_ON_REQUEST`). Step 3 runs before any read, so a refusal
there never reveals whether the account exists.

| Situation | Status | `error.code` | `error.reason` |
|---|---|---|---|
| No session | **401** | `UNAUTHORIZED` | — |
| Lacks `USER_CLOSE_ON_REQUEST` (also with `USER_DELETE` + `USER_HARD_DELETE`) | **403** | `FORBIDDEN` | — |
| System actor | **403** | `FORBIDDEN` | — |
| Actor = subject (support closing its own account) | **403** | `FORBIDDEN` | — |
| Target is a system account (`is_system_account = true`) | **403** | `FORBIDDEN` | — |
| Target holds an effective permission the actor lacks (an ADMIN closing a SUPER_ADMIN) | **403** | `FORBIDDEN` | `SUBJECT_OUTRANKS_ACTOR` |
| `POST` reason missing, blank or over 2000 characters | **400** | `VALIDATION_ERROR` | — |
| Account does not exist, or is already closed (`deleted_at` set) | **404** | `NOT_FOUND` | — |
| Target is the last active SUPER_ADMIN (HOS-4437; two of them closing each other at once) | **422** | `VALIDATION_ERROR` | `CANNOT_DELETE_LAST_SUPER_ADMIN` |
| `canCharge` (`puedeCobrarle`) answers yes | **422** | `VALIDATION_ERROR` | `ACCOUNT_CAN_STILL_BE_CHARGED` |
| A listing with `deleted_at IS NULL` is outside `PURGED` | **422** | `VALIDATION_ERROR` | `ACCOUNT_HAS_LISTINGS` |
| The live partner presence still holds content | **422** | `VALIDATION_ERROR` | `ACCOUNT_HAS_PARTNER_PRESENCE` |

The three refusals are unmet business rules (a manual step is still missing), not duplicates, so they answer 422 `VALIDATION_ERROR` and keep `reason` (HOS-2246). The admin dialog reads `reason` to name the missing step and reads the preview again.

`SUBJECT_OUTRANKS_ACTOR` (Coord-235) is decided inside the closure
transaction, right after the account row is locked and before anything else is
read or written: the subject's effective permissions must all be held by the
actor. They come from the SAME resolver the actor middleware uses,
`resolveEffectivePermissions` in `src/middlewares/actor.ts` (Coord-240: a
SUPER_ADMIN holds every permission; otherwise its roles' `role_permission` rows
plus its per-user grants, minus its denies), read without caches and failing
loudly. No role is compared:
support closes a peer or a less privileged account, never a more privileged
one. It runs after the 404, so it never reveals more than existence, which the
holder of the permission may already read.

A 422 refusal names the FIRST missing step of the manual closure, in its order
(charge, then listings, then presence), and writes nothing, not even the audit event.
As everywhere in `createAdminRoute`, the body is validated before the route
permission, so a `POST` without a valid body answers 400 before 403
(previous to this PR, Coord-184).

The code was proposed by this PR under owner letter BS; `GET` returns the three
preconditions so the panel can say which manual step is missing.

## Action 26 rejections (V5.6, HOS-1460)

Assigning or removing `SUPER_ADMIN` through the role routes requires the
action's own permission and a non-self subject, checked before reading the
subject or validating the reason. Rejections follow this order after route
authentication and its `USER_UPDATE_ROLES` gate:

| Situation | Status | `error.code` |
|---|---|---|
| Lacks `user.manageSuperAdminRole`, system actor, or actor = subject | **403** | `FORBIDDEN` |
| Reason missing, blank, or over 500 characters | **400** | `VALIDATION_ERROR` |
| Subject account does not exist | **404** | `NOT_FOUND` |

A caller without the route permission receives 403 before input validation. For
action 26, its own permission and self-action refusal precede reason validation;
reason validation precedes subject existence.

### Action 24 over a partner application made without an account (AC:V8a:12)

`GET` and `POST /api/v1/admin/partner-applications/{id}/replace-email`: the
same action 24, same permission (`USER_CLOSE_ON_REQUEST`), same step 3 with no
account as subject. The subject is the applicant, identified by the
application's mailbox, so `actor = subject` is decided by mailbox inside the
transaction. The account preconditions are NOT evaluated (no `canCharge`, no
listings, no presence).

| Situation | Status | `error.code` | `error.reason` |
|---|---|---|---|
| No session | **401** | `UNAUTHORIZED` | — |
| Lacks `USER_CLOSE_ON_REQUEST`, or system actor | **403** | `FORBIDDEN` | — |
| `POST` reason missing, blank or over 2000 characters | **400** | `VALIDATION_ERROR` | — |
| Application does not exist, or its mailbox was already replaced (`@pseudonym.invalid`) | **404** | `NOT_FOUND` | — |
| Actor = subject: the admin's own mailbox is the application's (ignoring case) | **403** | `FORBIDDEN` | — |
| A live account carries the mailbox and holds an effective permission the actor lacks | **403** | `FORBIDDEN` | `SUBJECT_OUTRANKS_ACTOR` |
| `POST`: a live account (`deleted_at IS NULL`) carries the mailbox, ignoring case | **409** | `ALREADY_EXISTS` | `APPLICATION_HAS_ACCOUNT` |

`APPLICATION_HAS_ACCOUNT` exists so this route is never a shortcut around
`puedeCobrarle`: that mailbox is replaced by closing the account, with its
preconditions. A refusal writes nothing, not even the audit event.

## Actions 11 and 12: step 3 refuses the actor's own account (HOS-1691)

`POST /api/v1/admin/trials/extend` (ACC:11):

| Situation | Status | `error.code` |
|---|---:|---|
| No session | 401 | `UNAUTHORIZED` |
| Lacks `TRIAL_EXTEND` | 403 | `FORBIDDEN` |
| Invalid body | 400 | `VALIDATION_ERROR` |
| Actor = subject (`userId` in the body, ignoring case), or system actor | 403 | `FORBIDDEN` |
| Trial does not exist | 404 | `NOT_FOUND` |
| Trial has ended | 409 | `ALREADY_EXISTS` |

Step 3 runs before reading the trial.

The admin moderation endpoints for accommodation, venue and experience listings (ACC:12):

| Situation | Status | `error.code` |
|---|---:|---|
| No session | 401 | `UNAUTHORIZED` |
| Lacks `LISTING_MODERATE` | 403 | `FORBIDDEN` |
| Invalid body | 400 | `VALIDATION_ERROR` |
| Listing does not exist or is deleted | 404 | `NOT_FOUND` |
| Actor = listing owner | 403 | `FORBIDDEN` |
| Incompatible state | 409 | `ALREADY_EXISTS` |

The listing row is read before its owner is checked, so 404 precedes step 3. A step 3 refusal writes nothing, including no domain event.

## Row 30: "I already fixed it" (V8a.1b, HOS-1492)

The protected report-fixed endpoints for accommodation, venue and experience listings:
the owner tells support that an open fix request (row 30) is corrected. No
body. It authorizes by ownership (`listingAccess` `READ_OWN`), not by a
permission, and under the owner's publication lock it re-reads the open fix
request before writing `owner_reported_fixed_at`.

| Situation | Status | `error.code` | `error.reason` |
|---|---|---|---|
| No session | **401** | `UNAUTHORIZED` | — |
| Listing does not exist, or belongs to somebody else | **404** | `NOT_FOUND` | — |
| The listing has no open fix request | **409** | `ALREADY_EXISTS` | `NO_OPEN_FIX_REQUEST` |

A repeat answers 200 with the instant of the first report and rewrites
nothing. The report writes no domain event, does not close the request and
does not move `inactive_since`.

## Public sellable plan catalog (B13a.5, HOS-1621)

`GET /api/v1/public/plan-catalog?vertical=` does not require a session. A `vertical` outside `accommodation | venue | experience | tourist` is a shape-validation 400. The route has no business rejections and reads only `current AND sellable` plan versions in its `plans` list (AC:B13a:11).

## Pricing situation (B13a.5, HOS-1621)

`GET /api/v1/protected/billing-subscription/pricing-situation/{vertical}` requires a session and returns 401 without one. A `vertical` outside `accommodation | venue | experience | tourist` is a shape-validation 400. It has no business rejections: it reads the same tourist VIP inheritance and live commitment gates as S1, and the same publication destination as PB1, without making a purchase decision. Its `TOURIST_VIP_INHERITED` and live commitment results mirror the S1 rejections `TOURIST_VIP_INHERITED` and `COMMITMENT_TAKEN` (AC:B13a:12). A live permanent grant answers `GRANTED` (HOS-2665) with the anchored `planId`, `planVersionId`, catalog `planName` and `since`; only a live commitment that is paid and in force (`ACTIVE`, `GRACE_PERIOD`, `CANCEL_SCHEDULED`) wins over it, while any other live status (`PENDING_AUTHORIZATION`, `PAUSED`, `SUSPENDED`) yields to the grant; it is read and before the vertical's own question, so it replaces the grant's `COVERED`/`TRIAL` for hosts and `CHECKOUT` for tourists. Its plan mirrors the S1 rejection `PLAN_ALREADY_GRANTED`.

## Action 21 promo code rejections (B9b.4)

`GET /api/v1/admin/billing-promo-codes`, `POST /api/v1/admin/billing-promo-codes`, and
`POST /api/v1/admin/billing-promo-codes/{promoCodeId}/close` require
`BILLING_MANAGE_PROMO_CODES` in the route factory. The factory order is 401 → 403 → 400, so
an unauthenticated request is rejected before permission checks, and a signed-in actor without
the permission is rejected before query, params, or body validation.

| `reason` | Status | `error.code` |
|---|---:|---|
| `ADMINISTRATIVE_ACTION_FORBIDDEN` | 403 | `FORBIDDEN` |
| `PROMO_CODE_NOT_FOUND` | 404 | `NOT_FOUND` |
| `PROMO_CODE_ALREADY_EXISTS` | 409 | `ALREADY_EXISTS` |
| `PROMO_CODE_ALREADY_CLOSED` | 409 | `ALREADY_EXISTS` |
| `INVALID_PROMO_CODE_INPUT` | 422 | `VALIDATION_ERROR` |

The exhaustive `Record` lives in `src/routes/billing-promo/admin/rejections.ts`. A redemption
attempt for a closed code returns the existing `PROMO_CODE_NOT_AVAILABLE` response documented
under [Promo code redemption](#promo-code-redemption); closing a code adds no redemption reason.

### Referral program admin (HOS-3059)

`GET /api/v1/admin/billing/referrals`, `POST .../{id}/void`, `POST .../rewards/{id}/void` and
`GET|PATCH .../program` require `BILLING_MANAGE_REFERRALS` in the route factory, so the order is
401 → 403 → 400 → 404 → business, and the 403 is decided before any lookup. Voiding a referral
requires a `reason` note (400 without it); the note goes to the audit log, not to a column.
`PATCH /program` requires `expectedUpdatedAt` (400 without it) and each value is bounded (an overflow is 400, never 500).

| `reason` | Status | `error.code` |
|---|---:|---|
| `REFERRAL_ADMIN_FORBIDDEN` | 403 | `FORBIDDEN` |
| `REFERRAL_NOT_FOUND` | 404 | `NOT_FOUND` |
| `REFERRAL_REWARD_NOT_FOUND` | 404 | `NOT_FOUND` |
| `REFERRAL_NOT_VOIDABLE` (status is not `SIGNED_UP`/`QUALIFYING`/`QUALIFIED`, or its reward is `APPLIED`) | 409 | `ALREADY_EXISTS` |
| `REFERRAL_REWARD_NOT_VOIDABLE` (status is not `PENDING_APPLICATION`; an `APPLIED` reward never voids, AC-21) | 409 | `ALREADY_EXISTS` |
| `REFERRAL_REWARD_IN_FLIGHT` (the reward carries an in-flight claim younger than 30 minutes, so a sweep may be calling the provider; also answered by `POST /referrals/{id}/void` when it would void such a reward. Judged under the row lock) | 409 | `ALREADY_EXISTS` |
| `REFERRAL_PROGRAM_STALE` (`PATCH /program` with an `expectedUpdatedAt` that no longer matches the stored `updatedAt`, read under the row lock) | 409 | `ALREADY_EXISTS` |
| `INVALID_REFERRAL_PROGRAM_INPUT` (merged values break the cross-field rule, annual cap below reward months) | 422 | `VALIDATION_ERROR` |

The exhaustive `Record` lives in `src/routes/billing-referral/admin/rejections.ts`.

### Administrative plan change (ACC:10, HOS-1580)

`GET /api/v1/admin/billing-subscription/{subscriptionId}/plan-change-options`
uses `billing.changeSubscriptionPlan` and returns the current sellable billing
options for the subscription vertical, including the current option marker. It
also includes the subscription's anchored option when its version has left the
current sellable offer, so the current choice remains identifiable. It
returns 404 `SUBSCRIPTION_NOT_FOUND` when the row is absent and 403
`ADMINISTRATIVE_ACTION_FORBIDDEN` when the actor is the subject. Successful
reads record `BILLING_READ`.

Both the options GET and plan-change POST return 422 `VALIDATION_ERROR` with
`error.reason` and `error.details.reason` set to
`PARTNER_PLAN_CHANGE_UNSUPPORTED` for Partner subscriptions. Partner plan
changes are not supported; administrators must revoke the subscription and
configure the new plan again.

`GET /api/v1/admin/billing-subscription/{subscriptionId}` also returns optional
`subject` identity and `currentPlan` display information from the persisted
subscription associations.

`POST /api/v1/admin/billing-subscription/{subscriptionId}/plan-change` requires
`billing.changeSubscriptionPlan`. Its strict body has `billingOptionId`,
`expectedStatus: ACTIVE`, `confirmed: true`, and an optional note. Rejections
follow 401 authentication → 403 route permission → 400 body → 404
`SUBSCRIPTION_NOT_FOUND` → 403 `ADMINISTRATIVE_ACTION_FORBIDDEN` for actor equal
to subject → 409 `ADMINISTRATIVE_ACTION_STATE_CHANGED` → the owner plan-change
route's typed rejection map. A successful `SUCCESSION` returns the checkout URL
for the customer to authorize; `DOWNGRADE` and `REGRET` use the owner route's
outcomes. Only success writes a `BILLING_MUTATION` audit with `ACC_10` and the
administrator as actor.

### Administrative pause and resume (ACC:9, HOS-1580)

`GET /api/v1/admin/billing-subscription/{subscriptionId}/pause-preview`, `POST /pause`, and `POST /resume` each require `billing.pauseSubscription` at the route factory. Rejections follow 401 authentication → 403 route permission → 400 strict params/body → 404 `SUBSCRIPTION_NOT_FOUND` → 403 `ADMINISTRATIVE_ACTION_FORBIDDEN` for actor equal to subject → 409 `ADMINISTRATIVE_ACTION_STATE_CHANGED` when the observed status changed → the typed S8/S10 result. The POST bodies require `confirmed: true` and the observed `expectedStatus`; pause also requires `months` from 1 through 4.

Pause refuses `NOT_ACTIVE`, `COURTESY_IN_FORCE`, `PAUSE_COUNT_EXHAUSTED`, and `MONTHS_EXHAUSTED` with 409 `CONFLICT`; `NOT_PRINCIPAL`, `MANUAL_PAYER`, `NOT_MONTHLY`, `PLAN_DISALLOWS_PAUSE`, `MONTHS_OUT_OF_RANGE`, and `NO_PROVIDER_LINK` with 422 `VALIDATION_ERROR`. Resume refuses `NOT_PAUSED`, `NO_OPEN_PAUSE`, and `PAUSE_NOT_CUSTOMER_REQUEST` with 409; provider calls are forbidden for a courtesy pause. `NOT_APPLIED` and `LOST_RACE` are 409. Each typed error carries `error.reason` and `error.details.reason`. Provider rejection is 422 `PROVIDER_REJECTED`; transient provider failure is 503 with `Retry-After` when available. The preview records `BILLING_READ`, and only a successful POST records `BILLING_MUTATION` with `administrativeAction: ACC_9` and the admin as actor.

Protected addon purchase (`POST /api/v1/protected/billing/addons/purchases`) requires a non-guest session; absent authentication returns 401. The strict body rejects extra fields with 400, and it has no payment field: a `payment`, a card token or any other card data returns 400 for every product (HOS-2179 §6.2, AC-2). A one-time product is paid on a Mercado Pago payment page and a recurring one at its checkout; both answer 201 (`CREATED`) or 200 (`EXISTING`) with the sanitized `checkoutUrl` to redirect to. A replay of a one-time purchase that is no longer waiting answers 200 with `processing: false` and no `checkoutUrl`, so a paid purchase is never offered for payment again. A one-time purchase whose page could not be opened on this request answers with `processing: true` and no `checkoutUrl`. Product and target refusals return 404 `ADDON_PRODUCT_NOT_FOUND` and `ADDON_TARGET_NOT_FOUND`; an inaccessible or ineligible listing has the same `ADDON_TARGET_NOT_FOUND` response. The 409 purchase codes are `ADDON_NO_VALID_TITLE`, `ADDON_NOT_ELIGIBLE` (the plan does not grant the base capacity, the rubro does not match, or the plan already grants the key, HOS-2292), which carries `error.details.reason` with the closed reason the eligibility function gave: `NO_BASE_CAPACITY`, `RUBRO_MISMATCH` or `ALREADY_GRANTED` (HOS-3195; on the free choice route too), `ADDON_VERSION_NOT_CURRENT`, `ADDON_ALREADY_ACTIVE`, `ADDON_FREE_UNDER_GRANT`, `ADDON_ORDER_REQUEST_REUSED`, and `ADDON_ORDER_REQUEST_ABANDONED` (the order id was released, including a one-time purchase released before its page opened: mint a new one). A purchase for a vertical a live commercial agreement covers, or an account-wide one whose only possible titles are in such verticals, answers 409 `ALREADY_EXISTS` with `reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE'` (HOS-3585) before the title is read. A new order id over the same owner's waiting one-time purchase (the owner came back from the page without paying) answers 200 `EXISTING` with that purchase's page link while the page takes payments; once the page stopped taking payments, the purchase is decided by a search and a re-read by id: with no approved payment it is abandoned and the request proceeds (201 with a new page), with one it is activated and the request answers 409 `ADDON_ALREADY_ACTIVE` (also when it was activated while its page was being resumed), and a provider that does not answer returns 503. `PENDING_ELSEWHERE` (200 with `processing: true`) is left only for a recurring checkout and a card order still waiting; it carries no order id the screen can read, so the screen ends it with the come-back-later copy instead of waiting. A provider refusal of the checkout or of the payment page returns 422 `PROVIDER_REJECTED`; transient provider failures return 503 as in signup. `GET /api/v1/protected/billing/addons/purchases/{orderRequestId}` returns 404 `ADDON_PURCHASE_NOT_FOUND` for an absent purchase or one owned by another actor. For a one-time purchase still waiting on its page, it first searches the payments by reference and re-reads each by id (HOS-2179 §5.3 path 2); a provider that does not answer leaves the stored state, never an error.

Protected owner recurring addons (`GET /api/v1/protected/billing/addons/instances`) require a non-guest session and return only the actor's `PERIODICO` instances in `PENDING_AUTHORIZATION` or `ACTIVE`, ordered by acquisition time and id. Optional `listingId` must be a UUID. `POST /api/v1/protected/billing/addons/instances/{instanceId}/withdrawal` withdraws one such instance through A5 and returns 200 with its cancelled status and provider call result. Both routes reject without a session or for a guest with 401. The withdrawal rejects a malformed UUID with 400 `VALIDATION_ERROR`, an absent or foreign instance with 404 `NOT_FOUND`, and a one-time or terminal instance with 409 `ALREADY_EXISTS` and `error.reason: ADDON_NOT_WITHDRAWABLE`. No permission beyond the owner's session is required. A successful withdrawal records `BILLING_MUTATION` with the requesting actor id.

Protected free addon choice (`POST /api/v1/protected/billing/addons/free-choices`) requires a non-guest session and a strict body without payment fields. The order is 401 authentication → 400 shape → 404 product or target existence and ownership → 409 business rules. `PRODUCT_NOT_FOUND` and `TARGET_NOT_FOUND` map to `ADDON_PRODUCT_NOT_FOUND` and `ADDON_TARGET_NOT_FOUND` (404). `NO_FREE_TITLE`, `NOT_ELIGIBLE`, `ADDON_VERSION_NOT_CURRENT`, `ALREADY_ACTIVE`, `PENDING_ELSEWHERE`, and `ORDER_REQUEST_REUSED` map to their `ADDON_*` codes (409), with `NOT_ELIGIBLE` answering `ADDON_NOT_ELIGIBLE` (HOS-2292). A valid choice returns 201 with an `ACTIVE` instance; replay or an already live free choice returns 200 with the same instance id. The paid purchase path rejects `FREE_UNDER_GRANT` with 409 `ADDON_FREE_UNDER_GRANT` before provider authorization.

### Owner pause and resume (HOS-1580)

The owner pause request also accepts optional `courtesyForfeitConfirmed: true`. For a live
`PAUSED · COURTESY` row, preview returns `offered: true` and `courtesyForfeit.endsAt` when
the S35 pause terms pass. The POST refuses missing confirmation with 409 `CONFLICT`,
reason `COURTESY_FORFEIT_NOT_CONFIRMED`; a confirmed POST replaces the courtesy pause
with a customer-request pause. Early owner resume still refuses a courtesy pause.

`GET /api/v1/protected/billing-subscription/{subscriptionId}/pause-preview` requires `BILLING_VIEW_OWN` and permits an unverified email for `READ_OWN`. The response reports `offered: false` with the typed S8 refusal reason (and `courtesyEndsAt` for `COURTESY_IN_FORCE`), or `offered: true` with allowed months, the UTC end date per month, remaining quota, and affected recurring addons.

`POST /{subscriptionId}/pause` takes a strict `{ months: 1..4 }` body and returns `PAUSED`, `pauseId`, `expectedEndAt`, and `complements`. `POST /{subscriptionId}/resume` takes a strict empty body and returns `RESUMED` with `nextCharge`. Both POST routes require a verified email. All three resolve ownership before calling the service; an alien id returns 404. The POST routes use the typed S8/S10 rejection mapping above and record `BILLING_MUTATION` only on success, without an administrative action id. A courtesy pause returns 409 `PAUSE_NOT_CUSTOMER_REQUEST` before any provider call.

`GET /api/v1/protected/billing-subscription/{subscriptionId}/plan-change-preview?billingOptionId=` requires `BILLING_VIEW_OWN` and permits an unverified email for `READ_OWN`. It writes nothing and never calls the provider. It answers `SUCCESSION` (amount and first charge), `DOWNGRADE` (amount, effective date and how many published listings go down) or `UNAVAILABLE` when the change would be refused; the reason is given by the `POST /plan-change` itself. An alien id or an unknown option returns 404.

The `POST /plan-change` of either tier answers 409 `CONFLICT` with `SCHEDULED_CHANGE_DUE` when the queued change it would undo or replace has reached its date, even if the cron has not applied it yet.

### Administrative temporary courtesy grant and previews (ACC:1, HOS-1592)

`GET /api/v1/admin/billing-subscription/{subscriptionId}/courtesy/grant-preview?months=N`,
`POST /api/v1/admin/billing-subscription/{subscriptionId}/courtesy/grant`, and
`GET /api/v1/admin/billing-subscription/{subscriptionId}/courtesy/revoke-preview` require
`BILLING_GRANT_COMPLIMENTARY`. The POST requires a strict body with `expectedStatus`,
integer `months` ≥ 1, nonempty `reason`, and `confirmed: true`. Rejections follow
401 authentication → 403 route permission → 400 input → 404 `SUBSCRIPTION_NOT_FOUND`
→ 403 `ADMINISTRATIVE_ACTION_FORBIDDEN` for actor equal to subject → 409
`ADMINISTRATIVE_ACTION_STATE_CHANGED` → service rules.

| Reason | Status | `error.code` |
|---|---:|---|
| `NOT_PRINCIPAL`, `NOT_MONTHLY`, `MONTHS_INVALID`, `NO_PROVIDER_LINK` | 422 | `VALIDATION_ERROR` |
| `SUBSCRIPTION_PAUSED`, `NOT_ELIGIBLE`, `LIVE_GRANT_ANCHOR` | 409 | `CONFLICT` |
| `COURTESY_NOT_APPLIED`, `LOST_RACE` | 409 | `CONFLICT` |

Both previews record `BILLING_READ`. A revoke preview outside a live courtesy returns
200 with `inForce: false` and `reason: COURTESY_NOT_IN_FORCE`. Only `GRANTED` and
`EXTENDED` record `BILLING_MUTATION`, using the courtesy grant id as resource id.

### Administrative temporary courtesy revocation (ACC:1, HOS-1590)

`POST /api/v1/admin/billing-subscription/{subscriptionId}/courtesy/revoke` requires
`BILLING_GRANT_COMPLIMENTARY`. The strict body is `{ expectedStatus: 'PAUSED',
confirmed: true, note? }`. Rejections follow 401 authentication → 403 route permission
→ 400 body or params → 404 `SUBSCRIPTION_NOT_FOUND` → 403
`ADMINISTRATIVE_ACTION_FORBIDDEN` for actor equal to subject → 409
`ADMINISTRATIVE_ACTION_STATE_CHANGED` → 409 `COURTESY_NOT_IN_FORCE` if the open pause
is not courtesy. `NOT_APPLIED` maps to 409 `RESUME_NOT_APPLIED`; no mutation audit is
written. Success returns `RESUMED` and `nextCharge` and records a billing mutation
audit with `administrativeAction: ACC_1`.

### Mi Suscripción: cortesía vigente y checkout sucesor (HOS-1580)

`GET /api/v1/protected/billing-subscription/` agrega `liveCourtesyMonths` opcional por suscripción (meses de cortesía no diferida restantes, cero cuando no hay grant vigente) y `succession.checkoutDeadline` opcional (fecha individual de la ventana de autorización de la sucesora; `null` si no se registró). La fecha sólo aparece cuando hay una sucesión con checkout abierto.

### Resending outgoing mail (HOS-3777)

`POST /api/v1/admin/outgoing-mail/{id}/resend` applies authorization and request validation before checking the original message. Once found, the following refusals are evaluated in order:

| Status | `error.code` | `error.reason` |
| --- | --- | --- |
| 422 | `VALIDATION_ERROR` | `MAIL_NOT_RESENDABLE` |
| 409 | `ALREADY_EXISTS` | `MAIL_ADDRESS_BOUNCED` |
| 409 | `ALREADY_EXISTS` | `MAIL_ACCOUNT_CLOSED` |
| 409 | `ALREADY_EXISTS` | `MAIL_STILL_QUEUED` |
