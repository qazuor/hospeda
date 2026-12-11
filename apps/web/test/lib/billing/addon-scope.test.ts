import { describe, expect, it } from 'vitest';
import {
    ADDON_STORE_VERTICALS,
    describeAddonScope,
    filterOffersByVertical,
    orderAddonOffers,
    storeVerticals,
    verticalFromLocation
} from '@/lib/billing/addon-scope';

const ALL = ['accommodation', 'venue', 'experience'] as const;

describe('ADDON_STORE_VERTICALS', () => {
    it('is the canonical set of verticals that own publications', () => {
        expect([...ADDON_STORE_VERTICALS].sort()).toEqual([...ALL].sort());
    });
});

describe('describeAddonScope', () => {
    it.each([
        ['LISTING', 'listing'],
        ['VERTICAL_SUBSCRIPTION', 'subscription'],
        ['USER', 'account'],
        ['GLOBAL', 'account']
    ] as const)('maps %s to the «%s» way of attaching', (scopeType, how) => {
        // Act
        const result = describeAddonScope({
            scopeType,
            verticals: ['accommodation'],
            allVerticals: ALL
        });
        // Assert
        expect(result.how).toBe(how);
    });

    it('names the vertical of a single-vertical add-on', () => {
        expect(
            describeAddonScope({
                scopeType: 'LISTING',
                verticals: ['venue'],
                allVerticals: ALL
            }).appliesTo
        ).toEqual({ kind: 'verticals', verticals: ['venue'] });
    });

    it('lists several verticals without repeats and without promising the missing one', () => {
        expect(
            describeAddonScope({
                scopeType: 'LISTING',
                verticals: ['accommodation', 'venue', 'venue'],
                allVerticals: ALL
            }).appliesTo
        ).toEqual({ kind: 'verticals', verticals: ['accommodation', 'venue'] });
    });

    it('says «all» when the add-on covers every vertical add-ons are sold for', () => {
        expect(
            describeAddonScope({
                scopeType: 'USER',
                verticals: ['experience', 'accommodation', 'venue'],
                allVerticals: ALL
            }).appliesTo
        ).toEqual({ kind: 'all' });
    });

    it('says «all» for a GLOBAL scope whatever its verticals', () => {
        expect(
            describeAddonScope({ scopeType: 'GLOBAL', verticals: [], allVerticals: ALL }).appliesTo
        ).toEqual({ kind: 'all' });
    });

    it('never says «all» when there is a single vertical to cover', () => {
        expect(
            describeAddonScope({
                scopeType: 'VERTICAL_SUBSCRIPTION',
                verticals: ['accommodation'],
                allVerticals: ['accommodation']
            }).appliesTo
        ).toEqual({ kind: 'verticals', verticals: ['accommodation'] });
    });

    it('promises no vertical for an orphaned add-on with an empty list', () => {
        expect(
            describeAddonScope({ scopeType: 'LISTING', verticals: [], allVerticals: ALL }).appliesTo
        ).toEqual({ kind: 'verticals', verticals: [] });
    });
});

describe('storeVerticals', () => {
    it('merges the lists in the canonical vertical order, without repeats', () => {
        expect(
            storeVerticals({
                verticalLists: [['experience'], ['venue', 'accommodation'], ['venue']]
            })
        ).toEqual(['accommodation', 'venue', 'experience']);
    });

    it('keeps an unknown vertical after the canonical ones', () => {
        expect(storeVerticals({ verticalLists: [['mystery', 'venue']] })).toEqual([
            'venue',
            'mystery'
        ]);
    });
});

describe('orderAddonOffers (D-5)', () => {
    const offer = (id: string, price: number, compatibleVerticals: string[]) => ({
        id,
        price,
        compatibleVerticals
    });

    it('puts the add-ons of the account verticals first, then ascending price', () => {
        // Arrange
        const offers = [
            offer('experience-cheap', 100, ['experience']),
            offer('accommodation-dear', 900, ['accommodation']),
            offer('both-mid', 500, ['experience', 'venue']),
            offer('accommodation-cheap', 300, ['accommodation'])
        ];
        // Act
        const ordered = orderAddonOffers({ offers, accountVerticals: ['accommodation', 'venue'] });
        // Assert
        expect(ordered.map((entry) => entry.id)).toEqual([
            'accommodation-cheap',
            'both-mid',
            'accommodation-dear',
            'experience-cheap'
        ]);
    });

    it('orders by price alone when the account verticals are unknown', () => {
        const offers = [offer('b', 200, ['venue']), offer('a', 100, ['experience'])];
        expect(
            orderAddonOffers({ offers, accountVerticals: null }).map((entry) => entry.id)
        ).toEqual(['a', 'b']);
    });

    it('is stable for equal prices and does not mutate its input', () => {
        const offers = [offer('first', 100, ['venue']), offer('second', 100, ['venue'])];
        const copy = [...offers];
        expect(
            orderAddonOffers({ offers, accountVerticals: ['venue'] }).map((entry) => entry.id)
        ).toEqual(['first', 'second']);
        expect(offers).toEqual(copy);
    });
});

describe('filterOffersByVertical', () => {
    const offers = [
        { id: 'a', compatibleVerticals: ['accommodation'] },
        { id: 'both', compatibleVerticals: ['accommodation', 'venue'] },
        { id: 'v', compatibleVerticals: ['venue'] }
    ];

    it('keeps every offer with no vertical selected', () => {
        expect(filterOffersByVertical({ offers, vertical: null })).toHaveLength(3);
    });

    it('keeps the offers that apply to the vertical, multi-vertical ones included', () => {
        expect(
            filterOffersByVertical({ offers, vertical: 'venue' }).map((entry) => entry.id)
        ).toEqual(['both', 'v']);
    });
});

describe('verticalFromLocation (D-3)', () => {
    const available = ['accommodation', 'venue'];

    it('reads ?vertical=<slug>', () => {
        expect(verticalFromLocation({ search: '?vertical=venue', hash: '', available })).toBe(
            'venue'
        );
    });

    it('resolves the legacy #addons-<slug> anchor to the same filter', () => {
        expect(verticalFromLocation({ search: '', hash: '#addons-accommodation', available })).toBe(
            'accommodation'
        );
    });

    it('prefers the query over the anchor', () => {
        expect(
            verticalFromLocation({
                search: '?vertical=venue',
                hash: '#addons-accommodation',
                available
            })
        ).toBe('venue');
    });

    it('ignores a vertical the store has no chip for, and unrelated anchors', () => {
        expect(
            verticalFromLocation({ search: '?vertical=tourist', hash: '', available })
        ).toBeNull();
        expect(
            verticalFromLocation({ search: '', hash: '#recurring-addons', available })
        ).toBeNull();
        expect(verticalFromLocation({ search: '', hash: '', available })).toBeNull();
    });
});
