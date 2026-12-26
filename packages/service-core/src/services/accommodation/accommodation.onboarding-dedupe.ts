/**
 * Idempotency guard for `AccommodationService.createForOnboarding` (HOS-2745).
 *
 * One click on "Crear borrador" reached the API as four identical
 * `POST /host-onboarding/start` calls inside one second and created four drafts.
 * `/start` has no natural unique key (a host may own many drafts, even with the
 * same name), so the guard keys on the request itself: same owner, same
 * name/type/destination, same family, word and planned count (HOS-55), DRAFT,
 * created moments ago. Serialisation comes from a per-owner
 * `pg_advisory_xact_lock`, so it holds across API instances (a Coolify rollout
 * runs two for a while) and needs no schema change or client cooperation.
 *
 * @module accommodation.onboarding-dedupe
 */
import type { DrizzleClient } from '@repo/db';
import { accommodations, and, desc, eq, isNull, sql } from '@repo/db';
import { type AccommodationFamily, PublicationStatusEnum, type UnitNoun } from '@repo/schemas';

/**
 * Window in which an identical draft from the same owner counts as the same
 * request. Long enough to cover a slow first response plus a double click,
 * short enough that deliberately creating a second draft with the same data
 * (after waiting) still works.
 */
export const ONBOARDING_DRAFT_DEDUPE_WINDOW_SECONDS = 30;

/** Input of {@link acquireOnboardingLockAndFindRecentDraftId}. */
export interface FindRecentOnboardingDraftInput {
    /** Transaction the whole create runs in; the lock lives and dies with it. */
    readonly tx: DrizzleClient;
    readonly ownerId: string;
    readonly name: string;
    readonly type: string;
    readonly destinationId: string;
    readonly family: AccommodationFamily;
    /** `null` in a common listing. */
    readonly unitNoun: UnitNoun | null;
    /** `null` when the owner did not say how many units they have. */
    readonly plannedUnitCount: number | null;
}

/**
 * Takes the per-owner advisory lock (blocking concurrent onboarding creates of
 * the same owner until this transaction ends) and returns the id of an
 * identical live DRAFT created inside the dedupe window, or `null`.
 *
 * MUST be called inside the create transaction, before inserting.
 *
 * @param input - Transaction and the identity of the request.
 * @returns The existing draft id, or `null` when the caller should create.
 */
export async function acquireOnboardingLockAndFindRecentDraftId(
    input: FindRecentOnboardingDraftInput
): Promise<string | null> {
    const { tx, ownerId, name, type, destinationId, family, unitNoun, plannedUnitCount } = input;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`onboarding-draft:${ownerId}`}))`);
    const rows = await tx
        .select({ id: accommodations.id })
        .from(accommodations)
        .where(
            and(
                eq(accommodations.ownerId, ownerId),
                eq(accommodations.name, name),
                eq(accommodations.type, type as typeof accommodations.$inferSelect.type),
                eq(accommodations.destinationId, destinationId),
                eq(accommodations.family, family),
                // Both are NULL when the request does not carry them, and `=` never matches NULL.
                sql`${accommodations.unitNoun} IS NOT DISTINCT FROM ${unitNoun}`,
                sql`${accommodations.plannedUnitCount} IS NOT DISTINCT FROM ${plannedUnitCount}`,
                eq(accommodations.publicationStatus, PublicationStatusEnum.DRAFT),
                isNull(accommodations.deletedAt),
                sql`${accommodations.createdAt} >= now() - make_interval(secs => ${ONBOARDING_DRAFT_DEDUPE_WINDOW_SECONDS})`
            )
        )
        .orderBy(desc(accommodations.createdAt))
        .limit(1);
    return rows[0]?.id ?? null;
}
