/**
 * packages/service-core/test/services/accommodation/addMedia.moderation-default.test.ts
 *
 * Follow-up of #5175/#5190: `addMedia` defaulted an omitted moderation state to
 * PENDING, which nothing ever approves, so the photo was invisible forever.
 * The default is APPROVED, except inside an ACC_15 scope (support edit).
 */
import { resetDb, setDb } from '@repo/db';
import { ModerationStatusEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import type { ServiceConfig } from '../../../src/types';
import { runWithAdministrativeAuthorization } from '../../../src/utils/administrative-authorization';

// HOS-1642: the FAQ/media writes now run inside a transaction and write an
// owner-act event to `domain_event`. Unit tests have no database, so both
// need stand-ins: the DB-level transaction fake and the domain-event double
// (same pattern as the listing owner-act tests).
vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    const doubles = await import('../../helpers/owner-act-doubles');
    return {
        ...actual,
        domainEventModel: doubles.domainEventModelDouble,
        // The real models run against the setDb(...) stub, so the fake
        // transaction handle must BE that stubbed client (HOS-1642).
        withTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
            fn((actual as typeof import('@repo/db')).getDb())
        )
    };
});

vi.mock('../../../src/services/destination/destination.service', () => ({
    DestinationService: vi.fn().mockImplementation(function () {
        return {};
    })
}));

vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: vi.fn().mockReturnValue(null)
}));

const ACCOMMODATION_ID = '00000000-0000-4000-8000-0000000000a1';

const ownerActor = {
    id: '00000000-0000-4000-8000-0000000000ff',
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
};

/**
 * Minimal Drizzle stub for `AccommodationMediaModel.findAll` — which issues the
 * paginated row select and a count select in parallel — plus `count()` (a third
 * query since HOS-791, which measures the cap on the gallery alone) and the
 * `insert` that `create` performs.
 *
 * NOTE this stub answers every projected select with the same `visibleCount`
 * regardless of the `where` it was given, so it is structurally BLIND to the
 * `isFeatured: false` filter — it can assert that the cap fires, never that the
 * cap counted the right rows. That filter is pinned instead by
 * `apps/api/test/services/photo-limit-gallery-only.guard.test.ts`; the
 * venue and experience twins, which mock at the model level, assert it
 * behaviourally. `visibleCount` drives the count query, which is what the
 * cap reads.
 */
function makeMediaDbMock({ visibleCount }: { readonly visibleCount: number }) {
    const topRow = {
        id: '00000000-0000-4000-8000-0000000000b9',
        accommodationId: ACCOMMODATION_ID,
        sortOrder: Math.max(visibleCount - 1, 0),
        state: 'visible'
    };
    /**
     * A self-returning, awaitable Drizzle-builder stub. `findAll` composes its
     * query dynamically (`.$dynamic()`) and terminates in an `await`, so every
     * builder method has to return the chain and the chain itself has to be
     * thenable — a fixed `from().where().orderBy()...` nest breaks the moment
     * the model reorders or adds a call.
     */
    const makeChain = (rows: readonly unknown[]): Record<string, unknown> => {
        const chain: Record<string, unknown> = {};
        const self = () => chain;
        for (const method of [
            'from',
            'where',
            '$dynamic',
            'orderBy',
            'limit',
            'offset',
            'groupBy',
            'having',
            'innerJoin',
            'leftJoin'
        ]) {
            chain[method] = self;
        }
        chain.execute = () => Promise.resolve([...rows]);
        // biome-ignore lint/suspicious/noThenProperty: intentional awaitable mock builder
        chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
            Promise.resolve([...rows]).then(resolve, reject);
        return chain;
    };

    const rowQuery = makeChain(visibleCount > 0 ? [topRow] : []);
    const countQuery = makeChain([{ count: visibleCount }]);
    const valuesSpy = vi.fn((_row: unknown) => ({
        returning: () =>
            Promise.resolve([
                {
                    ...topRow,
                    id: '00000000-0000-4000-8000-0000000000bb',
                    sortOrder: visibleCount
                }
            ])
    }));
    const insertSpy = vi.fn(() => ({ values: valuesSpy }));
    return {
        select: vi.fn((projection?: unknown) => (projection ? countQuery : rowQuery)),
        insert: insertSpy,
        _valuesSpy: valuesSpy
    };
}

function buildService() {
    const accommodationModel = {
        findById: vi.fn().mockResolvedValue({
            id: ACCOMMODATION_ID,
            ownerId: ownerActor.id,
            slug: 'cabana-del-rio'
        })
    };
    return new AccommodationService({} as ServiceConfig, accommodationModel as never);
}

const MEDIA = {
    url: 'https://res.cloudinary.com/demo/image/upload/nueva.jpg',
    publicId: 'hospeda/dev/nueva'
};

async function addAndReadState({
    media,
    scoped
}: {
    readonly media: Record<string, unknown>;
    readonly scoped: boolean;
}) {
    const dbMock = makeMediaDbMock({ visibleCount: 0 });
    setDb(dbMock as never);
    const call = () =>
        buildService().addMedia(
            ownerActor as never,
            { accommodationId: ACCOMMODATION_ID, media } as never
        );
    const result = scoped
        ? await runWithAdministrativeAuthorization({
              authorization: { action: 'ACC_15', subjectId: 'owner-subject-id' },
              run: call
          })
        : await call();
    expect(result.error).toBeUndefined();
    expect(dbMock._valuesSpy).toHaveBeenCalledTimes(1);
    return (dbMock._valuesSpy.mock.calls[0]?.[0] as { moderationState?: string }).moderationState;
}

describe('AccommodationService.addMedia — default moderation state', () => {
    afterEach(() => {
        resetDb();
    });

    it('defaults an omitted moderationState to APPROVED', async () => {
        expect(await addAndReadState({ media: MEDIA, scoped: false })).toBe(
            ModerationStatusEnum.APPROVED
        );
    });

    it('keeps an explicit PENDING moderationState', async () => {
        expect(
            await addAndReadState({
                media: { ...MEDIA, moderationState: ModerationStatusEnum.PENDING },
                scoped: false
            })
        ).toBe(ModerationStatusEnum.PENDING);
    });

    it('defaults to PENDING inside an ACC_15 scope (support edit)', async () => {
        expect(await addAndReadState({ media: MEDIA, scoped: true })).toBe(
            ModerationStatusEnum.PENDING
        );
    });
});
