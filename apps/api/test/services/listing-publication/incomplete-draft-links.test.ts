import { PublicationStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findIncompleteDrafts } from '../../../src/services/listing-publication/incomplete-draft-links';

const { accommodationFindAll, venueFindAll, experienceFindAll } = vi.hoisted(() => ({
    accommodationFindAll: vi.fn<typeof readPage>(),
    venueFindAll: vi.fn<typeof readPage>(),
    experienceFindAll: vi.fn<typeof readPage>()
}));

vi.mock('@repo/db', () => ({
    accommodationModel: { findAll: accommodationFindAll },
    venueModel: { findAll: venueFindAll },
    experienceModel: { findAll: experienceFindAll }
}));

vi.mock('../../../src/services/listing-publication/listing-publish-completeness-batch', () => ({
    evaluateListingsPublishCompleteness: async ({ listings }: { listings: readonly Listing[] }) =>
        new Map(listings.filter(({ complete }) => !complete).map(({ id }) => [id, ['mainImage']]))
}));

const OWNER = 'owner';

function draft(id: string) {
    return {
        id,
        ownerId: OWNER,
        publicationStatus: PublicationStatusEnum.DRAFT,
        deletedAt: null as Date | null,
        complete: false
    };
}

type Listing = ReturnType<typeof draft>;

function readPage(
    where: Partial<Listing>,
    { page, pageSize }: { page: number; pageSize: number },
    rows: readonly Listing[]
) {
    const matches = rows.filter((row) =>
        Object.entries(where).every(([key, value]) => row[key as keyof Listing] === value)
    );
    const start = (page - 1) * pageSize;
    return { items: matches.slice(start, start + pageSize), total: matches.length };
}

describe('findIncompleteDrafts', () => {
    beforeEach(() => {
        for (const findAll of [accommodationFindAll, venueFindAll, experienceFindAll]) {
            findAll.mockReset().mockReturnValue({ items: [], total: 0 });
        }
    });

    it.each([
        ['accommodation', accommodationFindAll, '/mi-cuenta/propiedades/own/editar'],
        ['venue', venueFindAll, '/mi-cuenta/comercio/venue/own/editar'],
        ['experience', experienceFindAll, '/mi-cuenta/comercio/experience/own/editar']
    ])('returns only the owner’s incomplete draft hub for %s', async (_vertical, findAll, hub) => {
        const rows = [
            draft('own'),
            { ...draft('foreign'), ownerId: 'another-owner' },
            { ...draft('complete'), complete: true },
            { ...draft('published'), publicationStatus: PublicationStatusEnum.PUBLISHED }
        ];
        findAll.mockImplementation((where, options) => readPage(where, options, rows));

        await expect(findIncompleteDrafts({ userId: OWNER })).resolves.toEqual([hub]);
    });

    it.each([
        ['venue', venueFindAll],
        ['experience', experienceFindAll]
    ])('never counts a soft-deleted %s draft', async (_vertical, findAll) => {
        const rows = [{ ...draft('deleted'), deletedAt: new Date(0) }];
        findAll.mockImplementation((where, options) => readPage(where, options, rows));

        await expect(findIncompleteDrafts({ userId: OWNER })).resolves.toEqual([]);
    });

    it('continues after a full page with no incomplete drafts and stops at the total', async () => {
        const rows = [
            ...Array.from({ length: 100 }, (_, n) => ({
                ...draft(`complete-${n}`),
                complete: true
            })),
            draft('on-page-two')
        ];
        accommodationFindAll.mockImplementation((where, options) => readPage(where, options, rows));

        await expect(findIncompleteDrafts({ userId: OWNER })).resolves.toEqual([
            '/mi-cuenta/propiedades/on-page-two/editar'
        ]);
        expect(accommodationFindAll.mock.calls.map(([, options]) => options.page)).toEqual([1, 2]);
    });
});
