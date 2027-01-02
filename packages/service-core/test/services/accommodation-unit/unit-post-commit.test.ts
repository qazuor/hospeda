/**
 * The order of what a change of the units does besides writing them (HOS-4476): the event inside
 * the transaction and one refresh after the commit. What each operation leaves in the database is
 * in `test/integration/services/unit-edit-effects.integration.test.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DrizzleClient } from '@repo/db';
import { PublicationStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAffectedCacheTags } from '../../../src/revalidation/entity-tag-mapper';
import {
    runUnitChange,
    type UnitEdit
} from '../../../src/services/accommodation-unit/unit-post-commit';
import { recordListingSubEntityEdit } from '../../../src/services/listing/listing-owner-act';
import { createActor } from '../../factories/actorFactory';

const steps = vi.hoisted(() => [] as string[]);
const tx = vi.hoisted(() => ({ name: 'the transaction' }));
const cache = vi.hoisted(() => ({ schedule: vi.fn(), destination: vi.fn() }));

const insert = vi.hoisted(() => vi.fn());

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    domainEventModel: { insert },
    DestinationModel: class {
        findById = cache.destination;
    },
    withTransaction: async (work: (client: unknown) => Promise<unknown>) => {
        try {
            const result = await work(tx);
            steps.push('commit');
            return result;
        } catch (error) {
            steps.push('rollback');
            throw error;
        }
    }
}));
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation: cache.schedule })
}));
vi.mock('../../../src/services/listing/listing-owner-act', () => ({
    recordListingSubEntityEdit: vi.fn()
}));

const listing: UnitEdit['listing'] = {
    id: '55000000-0000-4000-8000-000000000001',
    ownerId: '55000000-0000-4000-8000-000000000002',
    name: 'Cabañas del Río',
    slug: 'cabanas-del-rio',
    destinationId: '55000000-0000-4000-8000-000000000003',
    family: 'COMPLEX',
    unitNoun: 'CABIN',
    publicationStatus: PublicationStatusEnum.PUBLISHED
};
const actor = createActor({ id: listing.ownerId });

const change = (edit: Partial<UnitEdit> | null = {}) =>
    runUnitChange(async (client: DrizzleClient) => {
        expect(client).toBe(tx);
        steps.push('write');
        return {
            result: 'saved',
            edit: edit && { listing, actor, fields: ['unitGroups', 'media'], ...edit }
        };
    });

beforeEach(() => {
    vi.clearAllMocks();
    steps.length = 0;
    cache.destination.mockResolvedValue({ slug: 'colon' });
    cache.schedule.mockImplementation(() => void steps.push('refresh'));
    vi.mocked(recordListingSubEntityEdit).mockImplementation(async () => {
        steps.push('event');
        return { recorded: true };
    });
});

describe('runUnitChange', () => {
    it('AC-8.11: refreshes the listing and the lists once, after the commit', async () => {
        expect(await change()).toBe('saved');

        expect(steps).toEqual(['write', 'event', 'commit', 'refresh']);
        const [scheduled] = cache.schedule.mock.calls[0] ?? [];
        expect(scheduled).toEqual({
            entityType: 'accommodation',
            id: listing.id,
            slug: listing.slug,
            destinationSlug: 'colon'
        });
        expect(getAffectedCacheTags(scheduled)).toEqual(
            expect.arrayContaining([`accom-${listing.slug}`, 'list-accom', 'dest-colon'])
        );
    });

    it('leaves one event, with every field and the transaction', async () => {
        await change();

        expect(recordListingSubEntityEdit).toHaveBeenCalledExactlyOnceWith({
            entityType: 'accommodation',
            listing,
            actor,
            field: ['unitGroups', 'media'],
            ctx: { tx }
        });
    });

    it('refreshes nothing when the event cannot be written: the change is rolled back', async () => {
        vi.mocked(recordListingSubEntityEdit).mockRejectedValue(new Error('no event'));

        await expect(change()).rejects.toThrow('no event');
        expect(steps).toEqual(['write', 'rollback']);
    });

    it('records a change nobody made as the job, which is no act of the owner', async () => {
        await change({ actor: null });

        expect(recordListingSubEntityEdit).not.toHaveBeenCalled();
        expect(insert).toHaveBeenCalledExactlyOnceWith({
            eventType: 'listing.edited',
            entityType: 'accommodation',
            entityId: listing.id,
            actorType: 'job',
            correlationId: expect.any(String),
            changes: [{ field: 'unitGroups' }, { field: 'media' }],
            tx
        });
        expect(steps).toEqual(['write', 'commit', 'refresh']);
    });

    it('does neither when nothing changed', async () => {
        expect(await change(null)).toBe('saved');
        expect(steps).toEqual(['write', 'commit']);
    });

    it('leaves the event and refreshes nothing when guests cannot see what changed', async () => {
        await change({ isPublic: false });
        expect(steps).toEqual(['write', 'event', 'commit']);
    });

    it.each(
        Object.values(PublicationStatusEnum).filter(
            (status) => status !== PublicationStatusEnum.PUBLISHED
        )
    )('leaves the event and refreshes nothing in a listing that is %s', async (status) => {
        await change({ listing: { ...listing, publicationStatus: status } });
        expect(steps).toEqual(['write', 'event', 'commit']);
    });

    it('answers what was saved although the refresh fails', async () => {
        cache.schedule.mockImplementation(() => {
            throw new Error('the cache is down');
        });
        expect(await change()).toBe('saved');
        expect(cache.schedule).toHaveBeenCalledTimes(1);
    });

    it('refreshes the listing although its city cannot be read', async () => {
        cache.destination.mockRejectedValue(new Error('down'));
        await change();
        expect(cache.schedule).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ slug: listing.slug, destinationSlug: undefined })
        );
    });
});

describe('every change of the units goes through runUnitChange', () => {
    /**
     * The transactions that do not: how many each file opens, and why. A new one is a read, or it
     * belongs in `runUnitChange`, whose type asks what was edited.
     */
    const OTHERS: Readonly<Record<string, number>> = {
        'unit-post-commit.ts': 1, // `runUnitChange` itself.
        'accommodation-unit-read.service.ts': 3, // Reads.
        'accommodation-common-area.service.ts': 1, // `list`, a read.
        'accommodation-family.service.ts': 1, // Only a draft; it records its own event.
        'unit-stats.service.ts': 1, // A read.
        'unit-occupancy.service.ts': 1 // The calendar, which leaves none in a common listing either.
    };
    const directory = resolve(__dirname, '../../../src/services/accommodation-unit');

    it('and only those files open a transaction of their own', () => {
        const found = Object.fromEntries(
            readdirSync(directory)
                .filter((file) => file.endsWith('.ts'))
                .map((file) => {
                    const source = readFileSync(join(directory, file), 'utf8');
                    return [
                        file,
                        source.match(/\b(withTransaction|\.transaction)\(/g)?.length ?? 0
                    ];
                })
                .filter(([, count]) => count !== 0)
        );
        expect(found).toEqual(OTHERS);
    });
});
