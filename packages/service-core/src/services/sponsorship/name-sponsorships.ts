import type { DrizzleClient } from '@repo/db';
import {
    type EntityRef,
    type EntityRefType,
    type Sponsorship,
    SponsorshipTargetTypeEnum
} from '@repo/schemas';
import { resolveEntityRefs } from '../entity-ref/resolve-entity-refs';

const TARGET_REF_TYPES: Readonly<Record<SponsorshipTargetTypeEnum, EntityRefType>> = {
    [SponsorshipTargetTypeEnum.EVENT]: 'event',
    [SponsorshipTargetTypeEnum.POST]: 'post'
};

/** What tells who sponsors and what is sponsored. */
type SponsorshipParties = Pick<Sponsorship, 'sponsorUserId' | 'targetType' | 'targetId'>;

/** The names of one sponsorship. */
export interface SponsorshipNames {
    /** Who sponsors. */
    readonly sponsor: EntityRef;
    /** The event or post being sponsored. */
    readonly target: EntityRef;
}

/**
 * Names the sponsor and the sponsored event or post of a page of sponsorships (HOS-4578): at most
 * one query for people, one for events and one for posts, whatever the number of rows. A failed
 * query rejects, so no sponsorship is listed without saying whose it is.
 *
 * INTERNAL: it returns names and emails and checks no permission. Call it with the rows of a list
 * that already did.
 *
 * @param input.items - The sponsorships of the page.
 * @param input.tx - Optional transaction client.
 * @returns The same rows, in order, with `sponsor` and `target`.
 */
export async function nameSponsorships<T extends SponsorshipParties>({
    items,
    tx
}: {
    readonly items: readonly T[];
    readonly tx?: DrizzleClient;
}): Promise<(T & SponsorshipNames)[]> {
    const sponsorOf = (row: T) => ({ type: 'user' as const, id: row.sponsorUserId });
    const targetOf = (row: T) => ({ type: TARGET_REF_TYPES[row.targetType], id: row.targetId });
    const { refFor } = await resolveEntityRefs({
        refs: items.flatMap((row) => [sponsorOf(row), targetOf(row)]),
        tx
    });
    return items.map((row) => ({
        ...row,
        sponsor: refFor(sponsorOf(row)),
        target: refFor(targetOf(row))
    }));
}
