import { describe, expect, it } from 'vitest';
import {
    allocateUnitSlots,
    comparePublicationOrder,
    orderRestorationCandidates,
    type PublicationQueueEntry,
    selectSurplusToLower,
    type UnitSlotEntry
} from '../../src/publication/publication-order';

const date = (value: string) => new Date(value);

describe('publication order', () => {
    it('TEST:V6:5 orders publication ties by creation and id, with null first', () => {
        const publishedAt = date('2026-01-01T00:00:00Z');
        const sameCreated = date('2025-01-01T00:00:00Z');
        const entries: PublicationQueueEntry[] = [
            { id: 'z', createdAt: sameCreated, publishedAt },
            { id: 'a', createdAt: sameCreated, publishedAt },
            { id: 'older', createdAt: date('2024-01-01T00:00:00Z'), publishedAt },
            { id: 'recent-null', createdAt: date('2026-01-01T00:00:00Z'), publishedAt: null },
            { id: 'old-null', createdAt: date('2024-01-01T00:00:00Z'), publishedAt: null },
            { id: 'ancient', createdAt: sameCreated, publishedAt: date('1900-01-01T00:00:00Z') }
        ];
        expect([...entries].sort(comparePublicationOrder).map(({ id }) => id)).toEqual([
            'old-null',
            'recent-null',
            'ancient',
            'older',
            'a',
            'z'
        ]);
        expect(comparePublicationOrder(entries[4]!, entries[5]!)).toBeLessThan(0);
    });

    it('TEST:V6:5 selects the correct surplus at boundary limits', () => {
        const entries = ['a', 'b', 'c'].map((id, index) => ({
            id,
            createdAt: date(`2020-01-0${index + 1}T00:00:00Z`),
            publishedAt: date(`2021-01-0${index + 1}T00:00:00Z`)
        }));
        expect(
            selectSurplusToLower({ published: entries, limit: 0 }).map((item) => item.id)
        ).toEqual(['c', 'b', 'a']);
        expect(
            selectSurplusToLower({ published: entries, limit: Number.POSITIVE_INFINITY })
        ).toEqual([]);
        expect(selectSurplusToLower({ published: entries, limit: 3 })).toEqual([]);
        expect(selectSurplusToLower({ published: entries, limit: 4 })).toEqual([]);
        expect(
            selectSurplusToLower({ published: entries, limit: 2 }).map((item) => item.id)
        ).toEqual(['c']);
    });

    it('HOS-1984 restores the newest manual publish first, listings without an instant last', () => {
        const created = date('2025-01-01T00:00:00Z');
        const entries: PublicationQueueEntry[] = [
            { id: 'none', createdAt: created, publishedAt: null },
            { id: 'old', createdAt: created, publishedAt: date('2026-01-01T00:00:00Z') },
            { id: 'new', createdAt: created, publishedAt: date('2026-06-01T00:00:00Z') }
        ];
        expect(orderRestorationCandidates({ entries }).map(({ id }) => id)).toEqual([
            'new',
            'old',
            'none'
        ]);
    });

    it('brings back first the ones the owner chose, each side in its usual order', () => {
        const createdAt = date('2025-01-01T00:00:00Z');
        const entries: PublicationQueueEntry[] = [
            { id: 'oldest', createdAt, publishedAt: date('2026-01-01T00:00:00Z') },
            { id: 'old', createdAt, publishedAt: date('2026-02-01T00:00:00Z') },
            { id: 'new', createdAt, publishedAt: date('2026-03-01T00:00:00Z') },
            { id: 'newest', createdAt, publishedAt: date('2026-04-01T00:00:00Z') }
        ];
        const order = (keep: string[]) =>
            orderRestorationCandidates({ entries, keep: new Set(keep) }).map(({ id }) => id);
        expect(order(['oldest', 'old', 'gone'])).toEqual(['old', 'oldest', 'newest', 'new']);
        expect(order([])).toEqual(['newest', 'new', 'old', 'oldest']);
    });

    it('HOS-1984 breaks equal instants by newest createdAt', () => {
        const publishedAt = date('2026-06-01T00:00:00Z');
        const entries: PublicationQueueEntry[] = [
            { id: 'a', createdAt: date('2025-01-01T00:00:00Z'), publishedAt },
            { id: 'b', createdAt: date('2025-03-01T00:00:00Z'), publishedAt }
        ];
        expect(orderRestorationCandidates({ entries }).map(({ id }) => id)).toEqual(['b', 'a']);
    });

    it('HOS-1984 breaks equal createdAt by id, whatever the input order', () => {
        const createdAt = date('2025-01-01T00:00:00Z');
        const publishedAt = date('2026-06-01T00:00:00Z');
        const entries: PublicationQueueEntry[] = [
            { id: 'c', createdAt, publishedAt },
            { id: 'a', createdAt, publishedAt },
            { id: 'b', createdAt, publishedAt }
        ];
        for (const input of [entries, [...entries].reverse()]) {
            expect(orderRestorationCandidates({ entries: input }).map(({ id }) => id)).toEqual([
                'a',
                'b',
                'c'
            ]);
        }
    });

    it('HOS-1984 orders an all-null group by newest createdAt, then id', () => {
        const entries: PublicationQueueEntry[] = [
            { id: 'z', createdAt: date('2024-01-01T00:00:00Z'), publishedAt: null },
            { id: 'b', createdAt: date('2025-01-01T00:00:00Z'), publishedAt: null },
            { id: 'a', createdAt: date('2025-01-01T00:00:00Z'), publishedAt: null }
        ];
        expect(orderRestorationCandidates({ entries }).map(({ id }) => id)).toEqual([
            'a',
            'b',
            'z'
        ]);
    });

    it('TEST:V6:5 keeps the published prefix independent of input permutation', () => {
        const entries = ['a', 'b', 'c', 'd'].map((id, index) => ({
            id,
            createdAt: date(`2020-01-0${index + 1}T00:00:00Z`),
            publishedAt: date(`2021-01-0${index + 1}T00:00:00Z`)
        }));
        for (const input of [
            entries,
            [...entries].reverse(),
            [entries[2]!, entries[0]!, entries[3]!, entries[1]!]
        ]) {
            expect(
                selectSurplusToLower({ published: input, limit: 2 }).map(({ id }) => id)
            ).toEqual(['d', 'c']);
        }
    });

    it('TEST:B8b:15 keeps selected listings while lowering unselected surplus first', () => {
        const entries = ['a', 'b', 'c', 'd'].map((id, index) => ({
            id,
            createdAt: date(`2020-01-0${index + 1}T00:00:00Z`),
            publishedAt: date(`2021-01-0${index + 1}T00:00:00Z`)
        }));
        expect(selectSurplusToLower({ published: entries, limit: 2 }).map(({ id }) => id)).toEqual([
            'd',
            'c'
        ]);
        expect(
            selectSurplusToLower({ published: entries, limit: 2, keep: new Set() }).map(
                ({ id }) => id
            )
        ).toEqual(['d', 'c']);
        expect(
            selectSurplusToLower({ published: entries, limit: 2, keep: new Set(['c', 'd']) }).map(
                ({ id }) => id
            )
        ).toEqual(['b', 'a']);
        expect(
            selectSurplusToLower({
                published: entries,
                limit: 2,
                keep: new Set(['a', 'b', 'c'])
            }).map(({ id }) => id)
        ).toEqual(['d', 'c']);
        expect(
            selectSurplusToLower({ published: entries, limit: 2, keep: new Set(['foreign']) }).map(
                ({ id }) => id
            )
        ).toEqual(['d', 'c']);
    });
});

describe('unit slots under a cap (HOS-55)', () => {
    const unit = (
        id: string,
        status: UnitSlotEntry['status'],
        firstPublishedAt: string | null
    ): UnitSlotEntry => ({
        id,
        status,
        firstPublishedAt: firstPublishedAt ? date(firstPublishedAt) : null
    });
    const units = [
        unit('stored-old', 'STORED', '2020-01-01T00:00:00Z'),
        unit('no-date', 'PUBLISHED', null),
        unit('b', 'PUBLISHED', '2025-01-01T00:00:00Z'),
        unit('a', 'PUBLISHED', '2025-01-01T00:00:00Z'),
        unit('old', 'PUBLISHED', '2024-01-01T00:00:00Z')
    ];
    const ids = (list: readonly UnitSlotEntry[]) => list.map(({ id }) => id);

    it('covers the published first, then the oldest, then by id', () => {
        const result = allocateUnitSlots({ units, slots: 2 });
        expect(ids(result.published)).toEqual(['old', 'a']);
        expect(ids(result.stored)).toEqual(['b', 'no-date', 'stored-old']);
    });

    it('does not depend on the order it receives', () => {
        expect(allocateUnitSlots({ units: [...units].reverse(), slots: 2 })).toEqual(
            allocateUnitSlots({ units, slots: 2 })
        );
    });

    it('puts the chosen ones first and ignores an unknown choice', () => {
        const keep = new Set(['stored-old', 'foreign']);
        expect(ids(allocateUnitSlots({ units, slots: 2, keep }).published)).toEqual([
            'stored-old',
            'old'
        ]);
    });

    it('stores everything without slots, also below zero', () => {
        for (const slots of [0, -3]) {
            const result = allocateUnitSlots({ units, slots });
            expect(result.published).toEqual([]);
            expect(result.stored).toHaveLength(units.length);
        }
    });
});
