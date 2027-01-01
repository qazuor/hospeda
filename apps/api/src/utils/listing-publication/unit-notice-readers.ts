/**
 * What the unit notices of complexes and hotels read when they are rendered (HOS-55). Their payloads
 * carry ids only, so a renamed unit shows its new name and a deleted one is left out.
 *
 * @module utils/listing-publication/unit-notice-readers
 */
import { accommodations, accommodationUnits, and, eq, getDb, inArray, isNull } from '@repo/db';
import { trans } from '@repo/i18n';
import {
    GENERIC_UNIT_NOUN,
    type PendingUnitChoiceReader,
    resolveSharedNoun,
    type UnitNoticeNamesReader,
    type UnitNoticeNoun
} from '@repo/notifications';
import { PublicationStatusEnum, type UnitNoun } from '@repo/schemas';
import { readPendingUnitChoice } from '@repo/service-core';
import { getClock } from '../clock.js';
import { getListingAccessPorts } from '../listing-access/ports.js';

/** The owner's word for their units, in Spanish as the rest of these mails. */
function wordOf(noun: UnitNoun | null): UnitNoticeNoun {
    if (!noun) return GENERIC_UNIT_NOUN;
    const singular = trans.es[`accommodation-units.unit_noun.${noun}.singular`];
    const plural = trans.es[`accommodation-units.unit_noun.${noun}.plural`];
    return typeof singular === 'string' && typeof plural === 'string'
        ? { singular, plural }
        : GENERIC_UNIT_NOUN;
}

/**
 * Production {@link UnitNoticeNamesReader}. Every id is filtered by the owner: one of somebody else,
 * or deleted, is absent from the answer.
 */
export const readUnitNoticeNames: UnitNoticeNamesReader = async ({
    ownerId,
    listingIds,
    unitIds
}) => {
    const ofOwner = and(eq(accommodations.ownerId, ownerId), isNull(accommodations.deletedAt));
    const listings =
        listingIds.length > 0
            ? await getDb()
                  .select({
                      id: accommodations.id,
                      name: accommodations.name,
                      unitNoun: accommodations.unitNoun,
                      publicationStatus: accommodations.publicationStatus
                  })
                  .from(accommodations)
                  .where(and(ofOwner, inArray(accommodations.id, [...listingIds])))
            : [];
    const units =
        unitIds.length > 0
            ? await getDb()
                  .select({
                      id: accommodationUnits.id,
                      name: accommodationUnits.name,
                      listingId: accommodationUnits.accommodationId,
                      outOfService: accommodationUnits.outOfService,
                      status: accommodationUnits.status
                  })
                  .from(accommodationUnits)
                  .innerJoin(
                      accommodations,
                      eq(accommodations.id, accommodationUnits.accommodationId)
                  )
                  .where(
                      and(
                          ofOwner,
                          isNull(accommodationUnits.deletedAt),
                          inArray(accommodationUnits.id, [...unitIds])
                      )
                  )
            : [];
    return {
        listings: new Map(
            listings.map(({ id, name, unitNoun, publicationStatus }) => [
                id,
                {
                    name,
                    noun: wordOf(unitNoun),
                    isShown: publicationStatus === PublicationStatusEnum.PUBLISHED
                }
            ])
        ),
        units: new Map(units.map(({ id, ...unit }) => [id, unit]))
    };
};

/** Production {@link PendingUnitChoiceReader}: the same rule the job used, read again on sending. */
export const readPendingUnitChoiceForMail: PendingUnitChoiceReader = async (input) => {
    const pending = await readPendingUnitChoice(
        { ...input, now: getClock().clock.now() },
        { limitAfterPlanChange: getListingAccessPorts().limitAfterPlanChange }
    );
    if (!pending) return null;
    return {
        planName: pending.planName,
        effectiveAt: pending.effectiveAt,
        choices: pending.choices.map(({ nouns, ...choice }) => ({
            ...choice,
            noun: resolveSharedNoun({ nouns: nouns.map(wordOf) })
        }))
    };
};
