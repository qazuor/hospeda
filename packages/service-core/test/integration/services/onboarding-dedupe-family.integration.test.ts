/**
 * HOS-55 AC-1.12 (HOS-4470): two onboarding drafts with the same name, class and city are the same
 * request only when the family, the word and the planned count are the same too. Real database: the
 * comparison is SQL, and its NULLs are what could go wrong.
 */
import {
    accommodations,
    and,
    destinations,
    eq,
    isNull,
    userRole,
    userRoleAudit,
    users
} from '@repo/db';
import { type AccommodationCreateDraftHttp, AccommodationTypeEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { acquireOnboardingLockAndFindRecentDraftId } from '../../../src/services/accommodation/accommodation.onboarding-dedupe';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

// Who has the function is not what this file checks.
vi.mock('../../../src/services/accommodation-unit/accommodation-families-flag', () => ({
    canUseAccommodationFamilies: async () => true
}));

const ownerIds: string[] = [];
const destinationIds: string[] = [];

afterAll(async () => {
    await closeServiceTestPool();
});

afterEach(async () => {
    const db = getServiceTestDb();
    for (const id of ownerIds.splice(0)) {
        await db.delete(accommodations).where(eq(accommodations.ownerId, id));
        await db.delete(userRoleAudit).where(eq(userRoleAudit.userId, id));
        await db.delete(userRole).where(eq(userRole.userId, id));
        await db.delete(users).where(eq(users.id, id));
    }
    for (const id of destinationIds.splice(0)) {
        await db.delete(destinations).where(eq(destinations.id, id));
    }
});

async function seedOwnerAndDestination(): Promise<{ ownerId: string; destinationId: string }> {
    const db = getServiceTestDb();
    const ownerId = crypto.randomUUID();
    const destinationId = crypto.randomUUID();
    const uid = crypto.randomUUID().slice(0, 8);
    await db.insert(users).values({
        id: ownerId,
        email: `onb-fam-${uid}@example.com`,
        displayName: 'Onboarding Family',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    await db.insert(destinations).values({
        id: destinationId,
        slug: `onb-fam-dest-${uid}`,
        name: 'Onboarding Family Destination',
        destinationType: 'CITY',
        level: 4,
        path: `/onb-fam/dest-${uid}`,
        summary: 'Onboarding idempotency destination summary',
        description: 'Onboarding idempotency destination description',
        location: {
            state: 'Entre Rios',
            country: 'Argentina',
            coordinates: { lat: '-32.48', long: '-58.23' }
        },
        media: {
            featuredImage: {
                moderationState: 'APPROVED',
                url: 'https://example.com/onb-fam-destination.jpg'
            }
        },
        lifecycleState: 'ACTIVE'
    } as typeof destinations.$inferInsert);
    ownerIds.push(ownerId);
    destinationIds.push(destinationId);
    return { ownerId, destinationId };
}

const complex = { family: 'COMPLEX', unitNoun: 'CABIN', plannedUnitCount: 6 } as const;

/** Sends both requests in a row and returns the saved drafts. */
async function sendTwo(
    first: Partial<AccommodationCreateDraftHttp>,
    second: Partial<AccommodationCreateDraftHttp>
) {
    const { ownerId, destinationId } = await seedOwnerAndDestination();
    const service = new AccommodationService({ logger: createLoggerMock() });
    const actor = createActor({ id: ownerId });
    for (const extra of [first, second]) {
        const { error } = await service.createForOnboarding(actor, {
            name: 'Cabañas del río',
            summary: 'Seis cabañas con vista al río Uruguay',
            type: AccommodationTypeEnum.CABIN,
            destinationId,
            ...extra
        });
        expect(error).toBeUndefined();
    }
    return getServiceTestDb()
        .select({
            family: accommodations.family,
            unitNoun: accommodations.unitNoun,
            plannedUnitCount: accommodations.plannedUnitCount,
            price: accommodations.price,
            status: accommodations.publicationStatus
        })
        .from(accommodations)
        .where(and(eq(accommodations.ownerId, ownerId), isNull(accommodations.deletedAt)));
}

describe('AC-1.12 onboarding drafts and the family (real DB)', () => {
    it.each([
        ['a common listing and a complex', {}, complex],
        ['another word', complex, { ...complex, unitNoun: 'BUNGALOW' as const }],
        ['another count', complex, { ...complex, plannedUnitCount: 7 }],
        ['a count and none', complex, { ...complex, plannedUnitCount: undefined }]
    ])('creates two drafts for %s', async (_case, first, second) => {
        expect(await sendTwo(first, second)).toHaveLength(2);
    });

    it.each([
        ['common listings', {}, {}],
        ['common listings, one naming its family', {}, { family: 'SINGLE' as const }],
        ['complexes', complex, complex],
        [
            'complexes without a count',
            { ...complex, plannedUnitCount: undefined },
            { ...complex, plannedUnitCount: undefined }
        ]
    ])('keeps one draft for two identical %s', async (_case, first, second) => {
        expect(await sendTwo(first, second)).toHaveLength(1);
    });

    it('saves what the owner chose, in draft and without price', async () => {
        expect(await sendTwo(complex, complex)).toEqual([
            { ...complex, price: null, status: 'DRAFT' }
        ]);
    });

    // No request reaches this case: a complex and a hotel share no class. The comparison still
    // names the family, so it stays right if they ever do.
    it('tells families apart when everything else is the same', async () => {
        await sendTwo(complex, complex);
        const ownerId = ownerIds.at(-1) as string;
        const destinationId = destinationIds.at(-1) as string;
        const find = (family: 'COMPLEX' | 'HOTEL') =>
            getServiceTestDb().transaction((tx) =>
                acquireOnboardingLockAndFindRecentDraftId({
                    tx,
                    ownerId,
                    destinationId,
                    name: 'Cabañas del río',
                    type: AccommodationTypeEnum.CABIN,
                    ...complex,
                    family
                })
            );

        expect(await find('COMPLEX')).not.toBeNull();
        expect(await find('HOTEL')).toBeNull();
    });
});
