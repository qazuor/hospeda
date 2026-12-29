/**
 * Changes a listing between a common one, a complex and a hotel while it was never published
 * (HOS-55, US-1). A published one goes through a conversion instead.
 *
 * @module services/accommodation-unit/accommodation-family.service
 */
import {
    accommodationConversionModel,
    accommodations,
    accommodationUnitGroupModel,
    accommodationUnitModel,
    and,
    type DrizzleClient,
    discardUnits,
    EntitySlugHistoryModel,
    eq,
    isNull,
    listingPublicationModel,
    lockCalendarFeedsOfOwner,
    withTransaction
} from '@repo/db';
import {
    type AccommodationFamilyHttpBody,
    AccommodationFamilyHttpBodySchema,
    PublicationStatusEnum,
    ServiceErrorCode,
    SlugRedirectEntityTypeEnum,
    VerticalEnum
} from '@repo/schemas';
import { trialMachineLockKey } from '@repo/verticals';
import { z } from 'zod';
import { resolveRetiredSlug } from '../../base/base.crud.slug-history';
import { BaseService } from '../../base/base.service';
import { type Actor, type ServiceConfig, ServiceError, type ServiceOutput } from '../../types';
import { shouldRegenerateSlugOnListingChange } from '../../utils/listing-slug-policy';
import { entityNotFoundError } from '../../utils/not-found';
import {
    assertFamilyAndType,
    assertTypeFitsFamily
} from '../accommodation/accommodation.family-rules';
import { generateSlug } from '../accommodation/accommodation.helpers';
import { ACCOMMODATION_ENTITY_NAME } from '../entity-names';
import { buildListingOwnerActChanges, recordListingOwnerAct } from '../listing/listing-owner-act';
import { assertSupportEditContentOnly } from '../listing/listing-support-edit';
import {
    assertNoRepeatedCalendar,
    hasCalendarRows,
    moveCalendarToUnit,
    readFirstGroup
} from './family-first-group';
import { insertUnitGroup } from './insert-unit-group';
import { recomputeUnitDerivedFields } from './recompute-unit-derived-fields';
import { type LockedListing, lockEditableListing, unitRefusal } from './unit-listing-lock';

const vertical = VerticalEnum.ACCOMMODATION;

type FamilyInput = {
    readonly actor: Actor;
    readonly accommodationId: string;
    readonly data: AccommodationFamilyHttpBody;
};

/** What the listing is after {@link AccommodationFamilyService.change}. */
export type ChangedFamily = Pick<
    typeof accommodations.$inferSelect,
    'family' | 'type' | 'unitNoun' | 'plannedUnitCount' | 'slug'
>;

/** The locked listing with the columns the change reads. */
type Listing = LockedListing &
    ChangedFamily &
    Pick<typeof accommodations.$inferSelect, 'price' | 'extraInfo'>;

/** One change inside its transaction. */
interface Change {
    readonly listing: Listing;
    readonly next: ChangedFamily;
    readonly actor: Actor;
    readonly tx: DrizzleClient;
}

const wasLocked = (message: string): ServiceError =>
    unitRefusal({ code: ServiceErrorCode.FAMILY_LOCKED, message });

/** Refuses a listing whose family is already fixed. */
async function assertFamilyIsOpen({
    listing,
    tx
}: {
    readonly listing: LockedListing;
    readonly tx: DrizzleClient;
}): Promise<void> {
    if (listing.publicationStatus !== PublicationStatusEnum.DRAFT) {
        throw wasLocked('Only a draft changes its family');
    }
    const conversions = await accommodationConversionModel.findOpenSourcesByAccommodationIds(
        [listing.id],
        tx
    );
    if (conversions.length > 0) throw wasLocked('The listing has an open conversion');
    if (await listingPublicationModel.wasEverPublished({ tx, vertical, listingId: listing.id })) {
        throw wasLocked('The listing was published before');
    }
}

/** Refuses a complex while some group sells by the bed: only a hotel does. */
async function assertNoBedGroups({ listing, tx }: Pick<Change, 'listing' | 'tx'>): Promise<void> {
    const groups = await accommodationUnitGroupModel.findByAccommodation({
        accommodationId: listing.id,
        tx
    });
    const byTheBed = groups.filter(({ saleMode }) => saleMode === 'BED');
    if (byTheBed.length === 0) return;
    throw unitRefusal({
        code: ServiceErrorCode.FAMILY_INCOMPATIBLE_GROUPS,
        message: 'Only a hotel sells by the bed',
        details: { groupNames: byTheBed.map(({ name }) => name) }
    });
}

/**
 * The family of a listing that was never published.
 *
 * Lock order of the whole program, with the two owner locks first: publication, calendar
 * connections, listing. Nothing under the listing needs a lock of its own, because every writer of
 * groups, units and calendars takes the listing before.
 */
export class AccommodationFamilyService extends BaseService {
    constructor(config: ServiceConfig) {
        super(config, ACCOMMODATION_ENTITY_NAME);
    }

    /**
     * Turns the listing into another family, with everything the owner loaded:
     *
     * - A common listing gives its price, capacity, rooms and calendar to a first unit in draft.
     * - A complex or hotel that becomes a common listing loses its units, and says so before.
     * - Between a complex and a hotel only the class and the word change.
     *
     * A request for what the listing already is writes nothing, and neither does a refusal.
     *
     * @param input.accommodationId - The listing
     * @param input.data - What it becomes
     * @returns What it is now, or the refusal: `NOT_FOUND`, `FAMILY_LOCKED`,
     *   `FAMILY_NOT_AVAILABLE`, `TYPE_NOT_ALLOWED_FOR_FAMILY`, `UNITS_WOULD_BE_DISCARDED`,
     *   `FAMILY_INCOMPATIBLE_GROUPS`, `CALENDAR_ALREADY_CONNECTED`, or `VALIDATION_ERROR` naming a value a group cannot store
     */
    change(input: FamilyInput): Promise<ServiceOutput<ChangedFamily>> {
        const { accommodationId, data } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'changeFamily',
            input,
            // It moves rows with the credentials of the calendars: no query text may be logged.
            privateLogInput: { accommodationId, family: data?.family, type: data?.type },
            schema: z.object({
                accommodationId: z.uuid(),
                data: AccommodationFamilyHttpBodySchema
            }),
            execute: (valid, actor) =>
                withTransaction((tx) => this.applyChange({ ...valid, actor, tx }))
        });
    }

    private async applyChange({
        accommodationId,
        data,
        actor,
        tx
    }: FamilyInput & { readonly tx: DrizzleClient }): Promise<ChangedFamily> {
        const listing = await this.lockListing({ accommodationId, actor, tx });
        // Support edits content only, and neither the family nor the class is content.
        assertSupportEditContentOnly({ data: { family: data.family, type: data.type } });
        await assertFamilyIsOpen({ listing, tx });

        const isMulti = data.family !== 'SINGLE';
        const wanted = {
            family: data.family,
            type: data.type,
            unitNoun: isMulti ? (data.unitNoun ?? listing.unitNoun) : null,
            plannedUnitCount: isMulti ? (data.plannedUnitCount ?? listing.plannedUnitCount) : null
        };
        const { type, family, unitNoun, plannedUnitCount, slug } = listing;
        if (
            wanted.family === family &&
            wanted.type === type &&
            wanted.unitNoun === unitNoun &&
            wanted.plannedUnitCount === plannedUnitCount
        ) {
            return { family, type, unitNoun, plannedUnitCount, slug };
        }
        if (wanted.family !== family) {
            await assertFamilyAndType({
                family: wanted.family,
                type: wanted.type,
                ownerId: listing.ownerId
            });
        } else if (wanted.type !== type) {
            assertTypeFitsFamily({ family, type: wanted.type });
        }

        const next = {
            ...wanted,
            slug: shouldRegenerateSlugOnListingChange({
                currentPublicationStatus: listing.publicationStatus,
                currentName: listing.name,
                currentType: type,
                nextType: wanted.type,
                slugWasProvided: false
            })
                ? await generateSlug(wanted.type, listing.name, listing.id, tx)
                : slug
        };
        const change = { listing, next, actor, tx };
        if (family === next.family) await this.saveListing(change);
        else if (next.family === 'SINGLE') {
            await this.toCommon({ ...change, confirmed: data.confirmDiscard === true });
        } else if (family === 'SINGLE') await this.toMulti(change);
        else {
            if (next.family === 'COMPLEX') await assertNoBedGroups({ listing, tx });
            await this.saveListing(change);
        }
        return next;
    }

    /** Takes the locks in order and reads the listing under them. */
    private async lockListing({
        accommodationId,
        actor,
        tx
    }: Omit<FamilyInput, 'data'> & { readonly tx: DrizzleClient }): Promise<Listing> {
        const [found] = await tx
            .select({ ownerId: accommodations.ownerId })
            .from(accommodations)
            .where(and(eq(accommodations.id, accommodationId), isNull(accommodations.deletedAt)));
        if (!found) throw entityNotFoundError({ entityName: this.entityName });
        await listingPublicationModel.lock({
            tx,
            key: trialMachineLockKey({ userId: found.ownerId, vertical }).key
        });
        // A new connection reads the family before it waits for the listing.
        await lockCalendarFeedsOfOwner({ tx, accommodationId });
        const locked = await lockEditableListing({ accommodationId, actor, tx });
        if (locked.ownerId !== found.ownerId) {
            throw new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'Listing owner changed');
        }
        const [rest] = await tx
            .select({
                type: accommodations.type,
                slug: accommodations.slug,
                plannedUnitCount: accommodations.plannedUnitCount,
                price: accommodations.price,
                extraInfo: accommodations.extraInfo
            })
            .from(accommodations)
            .where(eq(accommodations.id, accommodationId));
        if (!rest) throw entityNotFoundError({ entityName: this.entityName });
        return { ...locked, ...rest };
    }

    /** A common listing that starts having units. */
    private async toMulti(change: Change): Promise<void> {
        const { listing, next, actor, tx } = change;
        const accommodationId = listing.id;
        const { values, hasValues } = readFirstGroup({ listing });
        // Always, whatever the listing has: its connections move together to one unit.
        await assertNoRepeatedCalendar({ accommodationId, listingName: listing.name, tx });
        const needsUnit = hasValues || (await hasCalendarRows({ accommodationId, tx }));
        // First of all: until the family changes, no calendar row may have a unit.
        await this.saveListing(change);
        if (needsUnit && next.unitNoun !== null) {
            const { units } = await insertUnitGroup({
                listing: { id: accommodationId, unitNoun: next.unitNoun },
                values,
                unitCount: 1,
                takenNames: [],
                actorId: actor.id,
                tx
            });
            const [unit] = units;
            if (!unit) throw new Error('The first unit was not created');
            await moveCalendarToUnit({
                accommodationId,
                ownerId: listing.ownerId,
                unitId: unit.id,
                tx
            });
        }
        await recomputeUnitDerivedFields({ accommodationId, cause: 'COMPOSITION', tx });
    }

    /** A complex or hotel that becomes a common listing. */
    private async toCommon({
        confirmed,
        ...change
    }: Change & { readonly confirmed: boolean }): Promise<void> {
        const { listing, tx } = change;
        const accommodationId = listing.id;
        const units = await accommodationUnitModel.findByAccommodation({ accommodationId, tx });
        if (units.length > 0 && !confirmed) {
            throw unitRefusal({
                code: ServiceErrorCode.UNITS_WOULD_BE_DISCARDED,
                message: 'The units of the listing would be deleted',
                details: { unitCount: units.length }
            });
        }
        await discardUnits({ tx, listingId: accommodationId, at: new Date() });
        // Before the family: on a common listing it does nothing, and the old price would stay.
        await recomputeUnitDerivedFields({ accommodationId, cause: 'COMPOSITION', tx });
        await this.saveListing(change);
    }

    /** Writes the family, the class and what goes with them, and records the act of the owner. */
    private async saveListing({ listing, next, actor, tx }: Change): Promise<void> {
        await tx
            .update(accommodations)
            .set({ ...next, updatedAt: new Date(), updatedById: actor.id })
            .where(eq(accommodations.id, listing.id));
        const retired = resolveRetiredSlug({
            entityType: SlugRedirectEntityTypeEnum.ACCOMMODATION,
            previous: listing,
            payload: next
        });
        if (retired) await new EntitySlugHistoryModel().recordRetiredSlug({ ...retired, tx });
        const { changes } = buildListingOwnerActChanges({ before: { ...listing }, payload: next });
        await recordListingOwnerAct({
            eventType: 'listing.edited',
            entityType: vertical,
            listing,
            actor,
            changes,
            ctx: { tx }
        });
    }
}
