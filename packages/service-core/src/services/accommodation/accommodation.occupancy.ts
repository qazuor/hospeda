/**
 * Accommodation occupancy calendar service (HOS-43 Phase 1 — manual).
 *
 * Structural precedent: fetch the accommodation via the model, 404 if
 * missing/soft-deleted, enforce ownership (`hasPermission(actor, ...ANY)` OR
 * `..._OWN`-equivalent + `actor.id === accommodation.ownerId`) inline (no
 * declarative `ownership:` route config), throw `ServiceError` on denial.
 * Functions return plain values/arrays (not the service-core `Result<T>`
 * envelope). (Formerly mirrored the now-retired
 * `accommodation.featured-toggle.ts`, removed HOS-929.)
 *
 * **Permission model (spec section 4.4 / 6):**
 * - Reads require ownership or `ACCOMMODATION_VIEW_ALL`
 *   — no `CAN_USE_CALENDAR` gate. A host who lost their calendar entitlement
 *   (e.g. downgraded plan) must still be able to SEE their existing occupancy
 *   data; only the ability to add/change it is gated.
 * - Writes (add/batch-toggle/remove) require `ACCOMMODATION_OCCUPANCY_MANAGE`
 *   AND ownership (or `ACCOMMODATION_UPDATE_ANY` staff bypass — there is no
 *   dedicated `ACCOMMODATION_OCCUPANCY_MANAGE_ANY` permission; reusing the
 *   existing accommodation-wide ANY permission for the staff bypass avoids
 *   adding a fourth permission for a single edge case). The `CAN_USE_CALENDAR`
 *   billing entitlement is enforced at the ROUTE layer (`requireEntitlement`
 *   in `apps/api/src/routes/accommodation/protected/{add,batch,remove}Occupancy.ts`),
 *   NOT here — gating it in the service via a direct DB-driven resolver
 *   diverged from the (since retired) `loadEntitlements()` path the frontend gate trusted
 *   (which includes the HOST draft-defaults fallback), so a brand-new host
 *   with no subscription yet could see the calendar UI but have every write
 *   403. The route-level gate reads the same `userEntitlements` context the
 *   frontend gate is built on.
 *
 * @module services/accommodation/accommodation-occupancy
 */

import {
    AccommodationModel,
    accommodationCalendarSyncModel,
    accommodationOccupancyModel
} from '@repo/db';
import type {
    Accommodation,
    AccommodationOccupancy,
    AccommodationOccupancyBatchInput,
    AccommodationOccupancyCreateInput,
    OwnerAccommodationOccupancy
} from '@repo/schemas';
import { OccupancySourceEnum, PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { entityNotFoundError } from '../../utils/not-found.js';
import { hasPermission } from '../../utils/permission.js';
import { withServiceTransaction } from '../../utils/transaction.js';
import { ACCOMMODATION_ENTITY_NAME } from '../entity-names.js';

/**
 * Minimal public-safe projection of an occupancy row (HOS-43 spec section 6:
 * "no internal notes/createdById leaked"). Deliberately omits `id`,
 * `accommodationId`, `externalEventId`, `note`, `createdById`, `createdAt`,
 * `updatedAt` — only what a tourist-facing consumer needs to know a day is
 * unavailable, and why (source, for a future "synced from Airbnb" badge).
 */
export interface PublicOccupancyEntry {
    readonly date: string;
    readonly isBlocked: boolean;
    readonly source: OccupancySourceEnum;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Fetches an accommodation by id, throwing `NOT_FOUND` when missing or
 * soft-deleted.
 *
 * The model is instantiated inside the function (not at module scope) so that
 * importing this module — e.g. via the service-core barrel — never touches the
 * `@repo/db` `AccommodationModel` export at load time. A top-level
 * `new AccommodationModel()` breaks collection of any test that partially mocks
 * `@repo/db` without that export.
 */
async function getAccommodationOrThrow(accommodationId: string): Promise<Accommodation> {
    const accommodationModel = new AccommodationModel();
    const accommodation = await accommodationModel.findById(accommodationId);
    if (!accommodation || accommodation.deletedAt !== null) {
        throw entityNotFoundError({ entityName: ACCOMMODATION_ENTITY_NAME });
    }
    return accommodation as Accommodation;
}

/**
 * Whether the actor may manage as owner or staff with `ACCOMMODATION_UPDATE_ANY`.
 */
function isOwnerOrStaff(actor: Actor, accommodation: Accommodation): boolean {
    return (
        actor.id === accommodation.ownerId ||
        hasPermission(actor, PermissionEnum.ACCOMMODATION_UPDATE_ANY)
    );
}

/** Whether the actor owns the accommodation or may inspect all accommodations. */
function isOwnerOrInspector(actor: Actor, accommodation: Accommodation): boolean {
    return (
        actor.id === accommodation.ownerId ||
        hasPermission(actor, PermissionEnum.ACCOMMODATION_VIEW_ALL)
    );
}

/**
 * Enforces the protected-read ownership gate: the actor must own the
 * accommodation (or hold `ACCOMMODATION_VIEW_ALL`).
 * No `CAN_USE_CALENDAR` check — reads are never gated by the entitlement.
 */
function assertOwnerReadAccess(actor: Actor, accommodation: Accommodation): void {
    if (!isOwnerOrInspector(actor, accommodation)) {
        throw entityNotFoundError({ entityName: ACCOMMODATION_ENTITY_NAME });
    }
}

/**
 * Enforces the write gate for add/batch-toggle/remove: `ACCOMMODATION_OCCUPANCY_MANAGE`
 * AND ownership (or the `ACCOMMODATION_UPDATE_ANY` staff bypass). Does NOT
 * check `CAN_USE_CALENDAR` — that billing entitlement is enforced at the
 * route layer (`requireEntitlement`), not here (see module doc).
 */
function assertManageAccess(actor: Actor, accommodation: Accommodation): void {
    const hasManage = hasPermission(actor, PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE);
    if (!hasManage || !isOwnerOrStaff(actor, accommodation)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: ACCOMMODATION_OCCUPANCY_MANAGE required, and actor must own this accommodation'
        );
    }
}

/**
 * Fetches occupancy rows for an accommodation — the full half-open range
 * `[from, to)` when both bounds are given, otherwise every row.
 */
async function fetchOccupancyRows(
    accommodationId: string,
    from?: string,
    to?: string
): Promise<AccommodationOccupancy[]> {
    if (from && to) {
        return accommodationOccupancyModel.findByAccommodationAndRange({
            accommodationId,
            from,
            to
        });
    }
    return accommodationOccupancyModel.findByAccommodation({ accommodationId });
}

/**
 * Flags each row with whether the host may free it by hand (HOS-4609): a sync
 * row whose calendar is no longer connected (no active connection row for that
 * provider). `MANUAL` rows are never flagged — they have their own edit flow.
 * Owner tier only: connection state must not reach the public read.
 */
async function withReleasableFlag(
    accommodationId: string,
    rows: readonly AccommodationOccupancy[]
): Promise<OwnerAccommodationOccupancy[]> {
    const connections = await accommodationCalendarSyncModel.findAllByAccommodation({
        accommodationId
    });
    const connected = new Set(
        connections.filter((connection) => connection.isActive).map((c) => c.provider)
    );
    return rows.map((row) => ({
        ...row,
        isReleasable: row.source !== OccupancySourceEnum.MANUAL && !connected.has(row.source)
    }));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Input for {@link getOwnerOccupancyForAccommodation}.
 */
export interface GetOwnerOccupancyForAccommodationInput {
    /** The actor requesting the calendar (must own it or hold ACCOMMODATION_VIEW_ALL). */
    readonly actor: Actor;
    /** The accommodation to read occupancy for. */
    readonly accommodationId: string;
    /** Inclusive lower bound, `YYYY-MM-DD`. Omit together with `to` to fetch every row. */
    readonly from?: string;
    /** Exclusive upper bound, `YYYY-MM-DD`. Omit together with `from` to fetch every row. */
    readonly to?: string;
}

/**
 * Reads an accommodation's occupancy calendar for its owner or for an
 * inspector holding `ACCOMMODATION_VIEW_ALL` (protected tier —
 * `GET /api/v1/protected/accommodations/:id/occupancy`).
 *
 * Gated by ownership or the inspection permission — no `CAN_USE_CALENDAR`
 * check (see module doc). Writes still require `ACCOMMODATION_UPDATE_ANY`.
 *
 * @param input - Actor, accommodation id, and optional half-open date range.
 * @returns The full row set (with `note`/`createdById`/`source` intact — this
 *   is the owner-facing tier, not the public projection), each row flagged with
 *   `isReleasable`.
 * @throws {ServiceError} `NOT_FOUND` when missing, soft-deleted, or inaccessible without `ACCOMMODATION_VIEW_ALL`.
 */
export async function getOwnerOccupancyForAccommodation(
    input: GetOwnerOccupancyForAccommodationInput
): Promise<OwnerAccommodationOccupancy[]> {
    const { actor, accommodationId, from, to } = input;
    const accommodation = await getAccommodationOrThrow(accommodationId);
    assertOwnerReadAccess(actor, accommodation);
    return withReleasableFlag(accommodationId, await fetchOccupancyRows(accommodationId, from, to));
}

/**
 * Input for {@link getAdminOccupancyForAccommodation}.
 */
export interface GetAdminOccupancyForAccommodationInput {
    /** The actor requesting the calendar — must hold `ACCOMMODATION_OCCUPANCY_VIEW`. */
    readonly actor: Actor;
    /** The accommodation to read occupancy for. */
    readonly accommodationId: string;
    /** Inclusive lower bound, `YYYY-MM-DD`. Omit together with `to` to fetch every row. */
    readonly from?: string;
    /** Exclusive upper bound, `YYYY-MM-DD`. Omit together with `from` to fetch every row. */
    readonly to?: string;
}

/**
 * Reads an accommodation's occupancy calendar for staff (admin tier —
 * `GET /api/v1/admin/accommodations/:id/occupancy`).
 *
 * No ownership scoping (staff may view ANY accommodation's calendar);
 * re-checks `ACCOMMODATION_OCCUPANCY_VIEW` here as defense-in-depth even
 * though the admin route's `requiredPermissions` already enforces it via
 * middleware, in case this function is ever called from a context without
 * that middleware (e.g. a future cron/report).
 *
 * @param input - Actor, accommodation id, and optional half-open date range.
 * @returns The full row set for the accommodation.
 * @throws {ServiceError} `NOT_FOUND` when the accommodation does not exist or
 *   is soft-deleted. `FORBIDDEN` when the actor lacks `ACCOMMODATION_OCCUPANCY_VIEW`.
 */
export async function getAdminOccupancyForAccommodation(
    input: GetAdminOccupancyForAccommodationInput
): Promise<AccommodationOccupancy[]> {
    const { actor, accommodationId, from, to } = input;
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_OCCUPANCY_VIEW)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: ACCOMMODATION_OCCUPANCY_VIEW required'
        );
    }
    await getAccommodationOrThrow(accommodationId);
    return fetchOccupancyRows(accommodationId, from, to);
}

/**
 * Input for {@link getPublicOccupancyForAccommodation}.
 */
export interface GetPublicOccupancyForAccommodationInput {
    /** The accommodation to read occupancy for. */
    readonly accommodationId: string;
    /** Inclusive lower bound, `YYYY-MM-DD`. Omit together with `to` to fetch every row. */
    readonly from?: string;
    /** Exclusive upper bound, `YYYY-MM-DD`. Omit together with `from` to fetch every row. */
    readonly to?: string;
}

/**
 * Reads an accommodation's BLOCKED days for the public tier (no actor —
 * `GET /api/v1/public/accommodations/:id/occupancy`).
 *
 * Returns the minimal {@link PublicOccupancyEntry} projection: `note` and
 * `createdById` are NEVER included in the response, and rows are filtered to
 * `isBlocked === true` (defensive — every Phase 1 row is already `true`, but
 * this keeps the contract correct if a future phase introduces a `false`
 * "explicitly free" row).
 *
 * @param input - Accommodation id and optional half-open date range.
 * @returns The public-safe occupancy projection.
 * @throws {ServiceError} `NOT_FOUND` when the accommodation does not exist or
 *   is soft-deleted.
 */
export async function getPublicOccupancyForAccommodation(
    input: GetPublicOccupancyForAccommodationInput
): Promise<PublicOccupancyEntry[]> {
    const { accommodationId, from, to } = input;
    await getAccommodationOrThrow(accommodationId);
    const rows = await fetchOccupancyRows(accommodationId, from, to);
    return rows
        .filter((row) => row.isBlocked)
        .map((row) => ({ date: row.date, isBlocked: row.isBlocked, source: row.source }));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Input for {@link addOccupancy}.
 */
export interface AddOccupancyInput {
    /** The actor performing the write (must own the accommodation, or hold ACCOMMODATION_UPDATE_ANY). */
    readonly actor: Actor;
    /** The single-day create input (carries `accommodationId`). */
    readonly input: AccommodationOccupancyCreateInput;
}

/**
 * Blocks a single day for an accommodation with `source=MANUAL`
 * (`POST /api/v1/protected/accommodations/:id/occupancy`).
 *
 * Idempotent (spec US-1): if the date already has a row — of ANY source —
 * the insert is a no-op (the model's `(accommodation_id, date)` unique
 * conflict target) and the existing row is returned instead of throwing.
 *
 * @param params - Actor and create input.
 * @returns The occupancy row for the requested date (newly inserted, or the
 *   pre-existing row when the date was already occupied).
 * @throws {ServiceError} `NOT_FOUND` when the accommodation does not exist or
 *   is soft-deleted. `FORBIDDEN` when the actor lacks `ACCOMMODATION_OCCUPANCY_MANAGE`
 *   / ownership. `INTERNAL_ERROR` in the (unreachable in practice) case where
 *   the conflict-skip row cannot be re-read.
 */
export async function addOccupancy(params: AddOccupancyInput): Promise<AccommodationOccupancy> {
    const { actor, input } = params;
    const accommodation = await getAccommodationOrThrow(input.accommodationId);
    assertManageAccess(actor, accommodation);

    const inserted = await accommodationOccupancyModel.batchUpsertManual({
        accommodationId: input.accommodationId,
        dates: [input.date],
        createdById: actor.id,
        note: input.note ?? null
    });

    if (inserted[0]) {
        return inserted[0];
    }

    // Conflict-skip: the date already had a row (any source). Idempotent
    // read-back instead of throwing (US-1: "re-togglear no duplica").
    const all = await accommodationOccupancyModel.findByAccommodation({
        accommodationId: input.accommodationId
    });
    const existing = all.find((row) => row.date === input.date);
    if (!existing) {
        // Unreachable in practice (the conflict that skipped the insert
        // implies a row exists), but fail loudly rather than return `undefined`.
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            `Occupancy row for ${input.date} could not be re-read after an insert conflict`
        );
    }
    return existing;
}

/**
 * Input for {@link batchToggleOccupancy}.
 */
export interface BatchToggleOccupancyInput {
    /** The actor performing the write (must own the accommodation, or hold ACCOMMODATION_UPDATE_ANY). */
    readonly actor: Actor;
    /** The batch toggle input (carries `accommodationId`, `dates`, `isBlocked`). */
    readonly input: AccommodationOccupancyBatchInput;
}

/**
 * Toggles a set of days blocked/unblocked for an accommodation
 * (`PATCH /api/v1/protected/accommodations/:id/occupancy/batch`).
 *
 * - `isBlocked: true` — idempotently upserts `source=MANUAL` rows for every
 *   date (pre-existing rows of any source are left untouched, per US-3).
 * - `isBlocked: false` — deletes only the `MANUAL` rows for those dates. With
 *   `input.sources` (HOS-4609) it deletes the named origins instead, a synced
 *   one only when its calendar is no longer connected.
 *
 * Returns the POST-operation state for exactly the requested dates (whether
 * newly inserted, pre-existing, deleted, or an untouched sync row left behind
 * by an unblock) — a single re-fetch after the write, rather than trusting
 * the model's insert/delete return values, keeps the response correct in
 * every idempotent branch without duplicating the "what does each row look
 * like now" logic here.
 *
 * @param params - Actor and batch input.
 * @returns The current occupancy rows for the requested dates after the operation.
 * @throws {ServiceError} `NOT_FOUND` when the accommodation does not exist or
 *   is soft-deleted. `FORBIDDEN` when the actor lacks `ACCOMMODATION_OCCUPANCY_MANAGE`
 *   / ownership.
 */
export async function batchToggleOccupancy(
    params: BatchToggleOccupancyInput
): Promise<OwnerAccommodationOccupancy[]> {
    const { actor, input } = params;
    const accommodation = await getAccommodationOrThrow(input.accommodationId);
    assertManageAccess(actor, accommodation);

    if (input.isBlocked) {
        await accommodationOccupancyModel.batchUpsertManual({
            accommodationId: input.accommodationId,
            dates: input.dates,
            createdById: actor.id,
            note: input.note ?? null
        });
    } else {
        if (input.sources === undefined) {
            await accommodationOccupancyModel.deleteManualByDates({
                accommodationId: input.accommodationId,
                dates: input.dates
            });
        } else {
            await accommodationOccupancyModel.deleteReleasableByDates({
                accommodationId: input.accommodationId,
                dates: input.dates,
                sources: input.sources
            });
        }
    }

    const requestedDates = new Set(input.dates);
    const all = await accommodationOccupancyModel.findByAccommodation({
        accommodationId: input.accommodationId
    });
    return withReleasableFlag(
        input.accommodationId,
        all.filter((row) => requestedDates.has(row.date))
    );
}

/**
 * Expands an inclusive `[startDate, endDate]` range into every `YYYY-MM-DD`
 * date in between, ascending.
 *
 * Timezone-safe by construction: each bound is parsed as UTC midnight
 * (`${date}T00:00:00Z`) and the cursor steps forward in fixed 24h epoch-ms
 * increments, re-serialized via `toISOString().slice(0, 10)` — never
 * `new Date(dateString)` local-timezone parsing followed by `setDate`, which
 * would be vulnerable to a DST transition silently dropping or duplicating a
 * day. UTC has no DST, so this is exact regardless of the host's local
 * timezone.
 *
 * @param startDate - Inclusive lower bound, `YYYY-MM-DD`.
 * @param endDate - Inclusive upper bound, `YYYY-MM-DD`.
 * @returns Every date in the range, ascending, inclusive of both bounds. An
 *   empty array if `endDate` is before `startDate` (the Zod schema layer is
 *   responsible for rejecting that before this is ever called).
 */
function expandDateRangeInclusive(startDate: string, endDate: string): string[] {
    const dates: string[] = [];
    let cursorMs = new Date(`${startDate}T00:00:00Z`).getTime();
    const endMs = new Date(`${endDate}T00:00:00Z`).getTime();
    const oneDayMs = 24 * 60 * 60 * 1000;

    while (cursorMs <= endMs) {
        dates.push(new Date(cursorMs).toISOString().slice(0, 10));
        cursorMs += oneDayMs;
    }

    return dates;
}

/**
 * Input for {@link updateOccupancyEvent}.
 */
export interface UpdateOccupancyEventInput {
    /** The actor performing the write (must own the accommodation, or hold ACCOMMODATION_UPDATE_ANY). */
    readonly actor: Actor;
    /** The accommodation whose manual event is being edited. */
    readonly accommodationId: string;
    /** Inclusive first day of the EXISTING manual event being replaced, `YYYY-MM-DD`. */
    readonly oldStartDate: string;
    /** Inclusive last day of the EXISTING manual event being replaced, `YYYY-MM-DD`. */
    readonly oldEndDate: string;
    /** Inclusive first day of the EDITED manual event, `YYYY-MM-DD`. */
    readonly newStartDate: string;
    /** Inclusive last day of the EDITED manual event, `YYYY-MM-DD`. */
    readonly newEndDate: string;
    /** The edited event's text. `null`/omitted clears the note. */
    readonly note?: string | null;
}

/** Max inclusive day-span allowed for the edited event's NEW and OLD ranges —
 * mirrors {@link AccommodationOccupancyBatchInputSchema}'s `dates` array
 * `.max(366)` cap on the batch-toggle endpoint. See the `VALIDATION_ERROR`
 * guard below for why this is enforced here in addition to the schema's own
 * `.refine()`.
 */
const MAX_EVENT_UPDATE_RANGE_DAYS = 366;

/**
 * Counts the days in the inclusive range `[startDate, endDate]`, WITHOUT
 * allocating the intermediate date array — used to reject an oversized OLD
 * or NEW range before {@link expandDateRangeInclusive} ever runs. Same
 * UTC-midnight epoch-ms diffing approach as
 * `daysBetweenInclusive` in `AccommodationOccupancyEventUpdateSchema`
 * (`@repo/schemas`).
 *
 * @param startDate - Inclusive lower bound, `YYYY-MM-DD`.
 * @param endDate - Inclusive upper bound, `YYYY-MM-DD`.
 * @returns The number of days spanned, inclusive of both bounds.
 */
function daysBetweenInclusive(startDate: string, endDate: string): number {
    const startMs = new Date(`${startDate}T00:00:00Z`).getTime();
    const endMs = new Date(`${endDate}T00:00:00Z`).getTime();
    return Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1;
}

/**
 * Atomically edits a MANUAL occupancy event — moves it from
 * `[oldStartDate..oldEndDate]` to `[newStartDate..newEndDate]` and/or changes
 * its note in a single DB transaction
 * (`PATCH /api/v1/protected/accommodations/:id/occupancy/event`).
 *
 * Both ranges are INCLUSIVE of their end date (see
 * {@link expandDateRangeInclusive} and the `AccommodationOccupancyEventUpdateSchema`
 * module doc in `@repo/schemas` for why this differs from the half-open
 * `GET .../occupancy?from&to` range).
 *
 * The NEW range is authoritative: this deletes the `MANUAL` rows across the
 * UNION of the OLD and NEW ranges (deduped) BEFORE upserting the NEW range,
 * all inside one `withServiceTransaction` boundary — an all-or-nothing move,
 * never a state where rows are gone but the new ones failed to write.
 * Including the NEW range in the pre-upsert delete (not just the OLD range)
 * matters when the new range overlaps a PRE-EXISTING, unrelated MANUAL event:
 * without it, `batchUpsertManual`'s `onConflictDoNothing` would silently skip
 * writing the new note on that overlapping date, while the endpoint still
 * reported success. Deleting the union first makes every date in the NEW
 * range unconditionally end up with the requested note, at the cost of
 * discarding whatever unrelated MANUAL event previously occupied that
 * overlap — an explicit, deliberate "last edit wins" contract for this
 * endpoint. Only `source=MANUAL` rows are ever touched, across the ENTIRE
 * union; sync-sourced rows (`GOOGLE_CALENDAR`/`AIRBNB`/`BOOKING`/`OTHER`) on
 * any of those dates are left completely untouched — same invariant as
 * {@link batchToggleOccupancy}.
 *
 * Re-validates `oldStartDate <= oldEndDate`, `newStartDate <= newEndDate`,
 * AND that BOTH the OLD and NEW ranges span at most
 * {@link MAX_EVENT_UPDATE_RANGE_DAYS} days here, even though
 * `AccommodationOccupancyEventUpdateSchema` (in `@repo/schemas`) already
 * declares the same invariants via `.refine()`.
 * The reason it was written that way is now HISTORY, and the conclusion
 * survives it (HOS-425). `apps/api`'s route factory feeds every request body
 * schema through `createOpenAPISchema`, and under Zod v4 a `.refine()` on a
 * `z.object()` no longer produces a distinct `ZodEffects` wrapper (refinements
 * are stored as inline `checks` on the `ZodObject` itself) — the factory's
 * `_def.typeName === 'ZodEffects'` detection was Zod v3-only and never
 * matched, so the rebuild silently dropped the top-level `.refine()` checks
 * before the schema reached the runtime body validator. That is FIXED: the
 * rebuild now carries object-level checks across, and the HTTP layer rejects
 * an inverted or oversized range with a 400 before this function is called.
 *
 * These checks stay anyway, for a reason that does not depend on the factory:
 * this function is reachable from callers that are not an HTTP request, and
 * the failure it prevents is not cosmetic — without it, an
 * unbounded/typo'd `newEndDate` (e.g. a year decades out) would expand into
 * tens of thousands of rows written in a single transaction, and an
 * unbounded OLD range (e.g. `oldStartDate:'1970-01-01'`,
 * `oldEndDate:'9999-12-31'`) would allocate a ~2.9M-entry date array before
 * any other guard runs — a memory-exhaustion DoS reachable by any
 * authenticated owner. Both day-span checks use a cheap day-diff
 * ({@link daysBetweenInclusive}) computed BEFORE either range is expanded
 * into an array via {@link expandDateRangeInclusive}.
 *
 * @param params - Actor, accommodation id, the OLD and NEW inclusive date
 *   ranges, and the new note.
 * @returns The current occupancy rows for the UNION of the old and new date
 *   ranges after the operation (whether newly inserted, pre-existing,
 *   deleted, or an untouched sync row) — a single re-fetch after the write,
 *   mirroring {@link batchToggleOccupancy}'s response contract, so the caller
 *   can merge the result into a per-date map without a second round trip.
 * @throws {ServiceError} `NOT_FOUND` when the accommodation does not exist or
 *   is soft-deleted. `FORBIDDEN` when the actor lacks `ACCOMMODATION_OCCUPANCY_MANAGE`
 *   / ownership. `VALIDATION_ERROR` when `oldStartDate > oldEndDate`,
 *   `newStartDate > newEndDate`, or either the OLD or NEW range spans more
 *   than {@link MAX_EVENT_UPDATE_RANGE_DAYS} days.
 */
export async function updateOccupancyEvent(
    params: UpdateOccupancyEventInput
): Promise<OwnerAccommodationOccupancy[]> {
    const { actor, accommodationId, oldStartDate, oldEndDate, newStartDate, newEndDate, note } =
        params;
    const accommodation = await getAccommodationOrThrow(accommodationId);
    assertManageAccess(actor, accommodation);

    if (oldStartDate > oldEndDate) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'oldStartDate must be on or before oldEndDate'
        );
    }
    if (newStartDate > newEndDate) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'newStartDate must be on or before newEndDate'
        );
    }

    // Day-diff (NOT array expansion) BEFORE calling `expandDateRangeInclusive`
    // on either range — a huge span (e.g. `oldStartDate:'1970-01-01'`,
    // `oldEndDate:'9999-12-31'`) must be rejected before it is ever
    // allocated into a ~2.9M-entry array. The NEW range is re-checked the
    // same way immediately below for the same reason.
    const oldRangeDays = daysBetweenInclusive(oldStartDate, oldEndDate);
    if (oldRangeDays > MAX_EVENT_UPDATE_RANGE_DAYS) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            `oldStartDate..oldEndDate must span at most ${MAX_EVENT_UPDATE_RANGE_DAYS} days (got ${oldRangeDays})`
        );
    }
    const newRangeDays = daysBetweenInclusive(newStartDate, newEndDate);
    if (newRangeDays > MAX_EVENT_UPDATE_RANGE_DAYS) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            `newStartDate..newEndDate must span at most ${MAX_EVENT_UPDATE_RANGE_DAYS} days (got ${newRangeDays})`
        );
    }

    const oldDates = expandDateRangeInclusive(oldStartDate, oldEndDate);
    const newDates = expandDateRangeInclusive(newStartDate, newEndDate);

    const unionDates = Array.from(new Set([...oldDates, ...newDates])).sort();

    await withServiceTransaction(async (txCtx) => {
        // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
        const tx = txCtx.tx!;
        await accommodationOccupancyModel.deleteManualByDates(
            { accommodationId, dates: unionDates },
            tx
        );
        await accommodationOccupancyModel.batchUpsertManual(
            {
                accommodationId,
                dates: newDates,
                createdById: actor.id,
                note: note ?? null
            },
            tx
        );
    });

    const unionDatesSet = new Set(unionDates);
    const all = await accommodationOccupancyModel.findByAccommodation({ accommodationId });
    return withReleasableFlag(
        accommodationId,
        all.filter((row) => unionDatesSet.has(row.date))
    );
}

/**
 * Input for {@link removeOccupancy}.
 */
export interface RemoveOccupancyInput {
    /** The actor performing the write (must own the accommodation, or hold ACCOMMODATION_UPDATE_ANY). */
    readonly actor: Actor;
    /** The accommodation to unblock a date on. */
    readonly accommodationId: string;
    /** `YYYY-MM-DD` date to unblock. */
    readonly date: string;
}

/**
 * Unblocks a single day for an accommodation
 * (`DELETE /api/v1/protected/accommodations/:id/occupancy/:date`).
 *
 * Only removes a `source=MANUAL` row for the date — a sync-sourced row
 * (Phase 2/3) for the same date is left untouched (US-1).
 *
 * @param params - Actor, accommodation id, and date.
 * @returns Whether a `MANUAL` row was actually deleted.
 * @throws {ServiceError} `NOT_FOUND` when the accommodation does not exist or
 *   is soft-deleted. `FORBIDDEN` when the actor lacks `ACCOMMODATION_OCCUPANCY_MANAGE`
 *   / ownership.
 */
export async function removeOccupancy(params: RemoveOccupancyInput): Promise<{ deleted: boolean }> {
    const { actor, accommodationId, date } = params;
    const accommodation = await getAccommodationOrThrow(accommodationId);
    assertManageAccess(actor, accommodation);

    const deletedCount = await accommodationOccupancyModel.deleteManualByDate({
        accommodationId,
        date
    });
    return { deleted: deletedCount > 0 };
}

// ---------------------------------------------------------------------------
// Reusable ownership guards (HOS-157 Phase 2 — calendar sync route layer)
// ---------------------------------------------------------------------------

/**
 * Input for {@link assertOccupancyManageAccess} / {@link assertOccupancyReadAccess}.
 */
export interface AssertOccupancyAccessInput {
    /** The actor whose access is being checked. */
    readonly actor: Actor;
    /** The accommodation the actor is trying to act on. */
    readonly accommodationId: string;
}

/**
 * Asserts the actor may MANAGE the accommodation's occupancy calendar
 * (`ACCOMMODATION_OCCUPANCY_MANAGE` + ownership, or the `ACCOMMODATION_UPDATE_ANY`
 * staff bypass), reusing the exact same gate as the manual write endpoints.
 *
 * Exposed for the Phase 2 Google Calendar sync routes (in `apps/api`, which
 * hold the OAuth/vault code and cannot live in service-core) so they enforce
 * the identical ownership + permission model without duplicating it. The
 * `CAN_SYNC_EXTERNAL_CALENDAR` billing entitlement is enforced separately at
 * the route via `requireEntitlement` (same split as `CAN_USE_CALENDAR` for the
 * manual endpoints — see this module's doc).
 *
 * @param input - Actor and accommodation id.
 * @returns The fetched accommodation (owner resolved).
 * @throws {ServiceError} `NOT_FOUND` when the accommodation does not exist or is
 * soft-deleted. `FORBIDDEN` when the actor lacks manage access.
 */
export async function assertOccupancyManageAccess(
    input: AssertOccupancyAccessInput
): Promise<Accommodation> {
    const accommodation = await getAccommodationOrThrow(input.accommodationId);
    assertManageAccess(input.actor, accommodation);
    return accommodation;
}

/**
 * Asserts the actor may READ the accommodation's occupancy calendar
 * (ownership, or `ACCOMMODATION_VIEW_ALL`) — no entitlement
 * or MANAGE permission required, matching the read gate of the manual
 * endpoints. Used by the Phase 2 sync-status route.
 *
 * @param input - Actor and accommodation id.
 * @returns The fetched accommodation (owner resolved).
 * @throws {ServiceError} `NOT_FOUND` when missing, soft-deleted, or inaccessible without inspection permission.
 */
export async function assertOccupancyReadAccess(
    input: AssertOccupancyAccessInput
): Promise<Accommodation> {
    const accommodation = await getAccommodationOrThrow(input.accommodationId);
    assertOwnerReadAccess(input.actor, accommodation);
    return accommodation;
}
