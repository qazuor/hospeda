/**
 * HOS-2705: experience promotions in the polymorphic target of `owner_promotions`.
 *
 * Runs against the real integration database (migrations applied from empty) and covers
 * what only SQL can prove:
 * - the CHECK rejects an experience promotion without an `entity_id`;
 * - an experience promotion is never read as an owner-wide accommodation one, and never
 *   spends the venue quota (nor the other way round);
 * - the experience quota count ignores other targets and counts scheduled promotions;
 * - the owner's list reads every non-deleted promotion of the experience and no one else's.
 */
import type { Accommodation, Experience, Venue } from '@repo/schemas';
import { TouristAudienceEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { OwnerPromotionModel } from '../../src/models/owner-promotion/ownerPromotion.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const model = new OwnerPromotionModel();

/** Every audience: these cases test the target, not the audience scope. */
const ALL_AUDIENCES = [TouristAudienceEnum.PLUS, TouristAudienceEnum.VIP] as const;

/** Creates an owner, a destination, one accommodation, one venue and one experience. */
async function fixtures(tx: DrizzleClient) {
    const owner = testData.user();
    const destination = testData.destination();
    await tx.insert(users).values(owner);
    await tx.insert(destinations).values(destination);
    const base = {
        summary: 'summary',
        description: 'description',
        ownerId: owner.id,
        destinationId: destination.id
    };
    const unique = () => ({
        name: `H2705 ${crypto.randomUUID()}`,
        slug: `h2705-${crypto.randomUUID()}`
    });
    const accommodation = await new AccommodationModel().create(
        { ...base, ...unique(), type: 'CABIN' } as Partial<Accommodation>,
        tx
    );
    const venue = await new VenueModel().create(
        { ...base, ...unique(), type: 'RESTAURANT', businessLines: ['food'] } as Partial<Venue>,
        tx
    );
    const experience = await new ExperienceModel().create(
        { ...base, ...unique(), type: 'EXCURSION' } as Partial<Experience>,
        tx
    );
    return { owner, accommodation, venue, experience };
}

/** Inserts one promotion row with raw SQL so every column is explicit. */
async function insertPromotion(
    tx: DrizzleClient,
    args: {
        readonly ownerId: string;
        readonly entityType: 'accommodation' | 'venue' | 'experience';
        readonly entityId: string | null;
        readonly accommodationId?: string | null;
        readonly lifecycleState?: string;
        readonly validFromOffsetDays?: number;
    }
): Promise<string> {
    const result = await tx.execute(
        sql`INSERT INTO owner_promotions
            (slug, owner_id, entity_type, entity_id, accommodation_id, title, discount_type,
             discount_value, lifecycle_state, valid_from)
            VALUES (${`h2705-${crypto.randomUUID()}`}, ${args.ownerId}, ${args.entityType},
                    ${args.entityId}, ${args.accommodationId ?? null}, 'fixture', 'percentage', 10,
                    ${args.lifecycleState ?? 'ACTIVE'},
                    now() + (${args.validFromOffsetDays ?? -1} || ' days')::interval)
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

describe('HOS-2705 experience promotions (integration)', () => {
    it('the CHECK rejects an experience promotion without entity_id and accepts one with it', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, experience } = await fixtures(tx);

            await tx.execute(sql`SAVEPOINT before_bad_insert`);
            const failure = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: null
            }).then(
                () => null,
                (error: unknown) => error as { cause?: { constraint?: string; code?: string } }
            );
            await tx.execute(sql`ROLLBACK TO SAVEPOINT before_bad_insert`);

            // The driver error rides in `cause` (23514 = check_violation).
            expect(failure?.cause?.code).toBe('23514');
            expect(failure?.cause?.constraint).toBe(
                'owner_promotions_listing_requires_entity_check'
            );
            await expect(
                insertPromotion(tx, {
                    ownerId: owner.id,
                    entityType: 'experience',
                    entityId: experience.id
                })
            ).resolves.toBeTypeOf('string');
        });
    });

    it('an experience promotion of the same owner is never returned for an accommodation', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodation, experience } = await fixtures(tx);
            const experiencePromotion = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id
            });

            const found = await model.findActiveForAccommodation(
                {
                    accommodationId: accommodation.id,
                    ownerId: owner.id,
                    touristAudiences: ALL_AUDIENCES
                },
                undefined,
                tx
            );

            expect(found.items.map((item) => item.id)).not.toContain(experiencePromotion);
            expect(found.total).toBe(0);
        });
    });

    it('counts only experience promotions that hold a slot, scheduled ones included', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodation, venue, experience } = await fixtures(tx);
            await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'accommodation',
                entityId: accommodation.id,
                accommodationId: accommodation.id
            });
            await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'venue',
                entityId: venue.id
            });
            await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id
            });
            await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id,
                validFromOffsetDays: 30
            });
            await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id,
                lifecycleState: 'ARCHIVED'
            });

            const experienceCount = await model.countActiveForExperienceOwner(
                { ownerId: owner.id },
                tx
            );
            const venueCount = await model.countActiveForVenueOwner({ ownerId: owner.id }, tx);

            expect(experienceCount).toBe(2);
            expect(venueCount).toBe(1);
        });
    });

    it('findOneOfExperience answers null for a promotion of another target', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, venue, experience } = await fixtures(tx);
            const experiencePromotion = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id
            });
            const venuePromotion = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'venue',
                entityId: venue.id
            });

            const own = await model.findOneOfExperience(
                { promotionId: experiencePromotion, experienceId: experience.id },
                tx
            );
            const wrongExperience = await model.findOneOfExperience(
                { promotionId: experiencePromotion, experienceId: crypto.randomUUID() },
                tx
            );
            const wrongType = await model.findOneOfExperience(
                { promotionId: venuePromotion, experienceId: venue.id },
                tx
            );

            expect(own?.id).toBe(experiencePromotion);
            expect(wrongExperience).toBeNull();
            expect(wrongType).toBeNull();
        });
    });

    it("lists every non-deleted promotion of the experience, in any state, and no one else's", async () => {
        await withTestTransaction(async (tx) => {
            const { owner, venue, experience } = await fixtures(tx);
            const live = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id
            });
            const archived = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id,
                lifecycleState: 'ARCHIVED'
            });
            const deleted = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'experience',
                entityId: experience.id
            });
            await tx.execute(
                sql`UPDATE owner_promotions SET deleted_at = now() WHERE id = ${deleted}`
            );
            const venuePromotion = await insertPromotion(tx, {
                ownerId: owner.id,
                entityType: 'venue',
                entityId: venue.id
            });

            const listed = await model.findByExperience({ experienceId: experience.id }, tx);

            const ids = listed.map((item) => item.id);
            expect(ids).toHaveLength(2);
            expect(ids).toEqual(expect.arrayContaining([live, archived]));
            expect(ids).not.toContain(deleted);
            expect(ids).not.toContain(venuePromotion);
        });
    });
});
