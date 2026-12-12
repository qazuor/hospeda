import type { AddonOffersResponse } from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddonOfferList } from '@/components/billing/addon-purchase/AddonOfferList';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations } from '@/lib/i18n';

const offer: AddonOffersResponse['items'][number] = {
    productId: '123e4567-e89b-42d3-a456-426614174001',
    addonVersionId: '123e4567-e89b-42d3-a456-426614174002',
    slug: 'test-pack',
    name: 'Catalog pack',
    description: 'Catalog description',
    price: 12345,
    currency: 'ARS',
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    compatibleVerticals: ['accommodation'],
    grantedKeys: ['max_accommodations'],
    scopeType: 'VERTICAL_SUBSCRIPTION',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    freeUnderGrantVerticals: []
};
const { t } = createTranslations('en');

describe('catalog offer cards', () => {
    it('shows catalog price, category, icon, description, and cycle in SSR', () => {
        const html = renderToString(
            <AddonOfferList
                offers={[offer]}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        expect(html).toContain('Catalog pack');
        expect(html).toContain('Catalog description');
        expect(html).toContain('Listings');
        expect(html).toContain('Monthly');
        expect(html).toContain(
            formatPrice({ amount: offer.price / 100, currency: offer.currency, locale: 'en' })
        );
        expect(html).toContain('aria-hidden="true"');
    });

    it('filters categories present in the catalog and restores all, grouping packs and boosts', () => {
        const boost = {
            ...offer,
            productId: 'boost',
            name: 'Catalog boost',
            scopeType: 'LISTING' as const,
            grantedKeys: ['featured_listing']
        };
        render(
            <AddonOfferList
                offers={[offer, boost]}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        expect(screen.getByRole('heading', { name: 'Recurring packs' })).toBeInTheDocument();
        expect(
            screen.getByRole('heading', { name: 'Listing boosts and extras' })
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Visibility' }));
        expect(screen.queryByTestId(`addon-offer-${offer.productId}`)).toBeNull();
        expect(screen.getByTestId('addon-offer-boost')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Visibility' })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        fireEvent.click(screen.getByRole('button', { name: 'All' }));
        expect(screen.getByTestId(`addon-offer-${offer.productId}`)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Photos and media' })).toBeNull();
    });

    it('keeps an active card visually enabled with a header pill but blocks buying again', () => {
        const onSelect = vi.fn();
        render(
            <AddonOfferList
                offers={[offer]}
                locale="en"
                t={t}
                isActive={() => true}
                onSelect={onSelect}
            />
        );
        const card = screen.getByTestId(`addon-offer-${offer.productId}`);
        expect(card).not.toBeDisabled();
        expect(card).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByText('Active').closest('button')).toBe(card);
        fireEvent.click(card);
        expect(onSelect).not.toHaveBeenCalled();
    });
});

describe('HOS-2988 unified store', () => {
    const accommodation = {
        ...offer,
        productId: 'acc-mid',
        name: 'Accommodation mid',
        price: 5000,
        scopeType: 'LISTING' as const,
        compatibleVerticals: ['accommodation']
    };
    const venue = {
        ...offer,
        productId: 'venue-cheap',
        name: 'Venue cheap',
        price: 1000,
        scopeType: 'VERTICAL_SUBSCRIPTION' as const,
        compatibleVerticals: ['venue']
    };
    const experience = {
        ...offer,
        productId: 'exp-dear',
        name: 'Experience dear',
        price: 9000,
        scopeType: 'USER' as const,
        compatibleVerticals: ['experience']
    };
    const multi = {
        ...offer,
        productId: 'multi',
        name: 'Multi vertical',
        price: 3000,
        scopeType: 'LISTING' as const,
        compatibleVerticals: ['accommodation', 'venue']
    };
    const offers = [experience, accommodation, multi, venue];
    const cardIds = () =>
        screen.getAllByTestId(/^addon-offer-/).map((el) => el.getAttribute('data-testid'));

    afterEach(() => window.history.replaceState(null, '', '/'));

    it('renders every offer in ONE list, a multi-vertical offer once, with its scope badge', () => {
        render(
            <AddonOfferList
                offers={offers}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        expect(screen.getAllByTestId('addon-offer-multi')).toHaveLength(1);
        expect(screen.getAllByTestId(/^addon-offer-/)).toHaveLength(4);
        expect(screen.getAllByTestId('addon-scope-badge')).toHaveLength(4);
        const multiCard = screen.getByTestId('addon-offer-multi');
        expect(within(multiCard).getByTestId('addon-scope-applies')).toHaveTextContent(
            'Accommodation · Food & nightlife'
        );
        expect(within(multiCard).getByTestId('addon-scope-how')).toHaveTextContent('Per listing');
        expect(screen.queryByText(/Add-ons for/)).toBeNull();
    });

    it('orders by ascending price inside each group (D-5)', () => {
        render(
            <AddonOfferList
                offers={offers}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        const order = cardIds();
        // Packs (subscription-scoped) come before boosts; inside the boosts: 3000 < 5000 < 9000.
        expect(order.indexOf('addon-offer-multi')).toBeLessThan(
            order.indexOf('addon-offer-acc-mid')
        );
        expect(order.indexOf('addon-offer-acc-mid')).toBeLessThan(
            order.indexOf('addon-offer-exp-dear')
        );
    });

    it('keeps a chosen chip when an unrelated hash changes, and re-filters on a store anchor', async () => {
        render(
            <AddonOfferList
                offers={offers}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Experiences' }));
        expect(cardIds()).toEqual(['addon-offer-exp-dear']);
        window.history.replaceState(null, '', '/#recurring-addons');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        expect(cardIds()).toEqual(['addon-offer-exp-dear']);
        window.history.replaceState(null, '', '/#addons-venue');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await waitFor(() =>
            expect(cardIds().sort()).toEqual(['addon-offer-multi', 'addon-offer-venue-cheap'])
        );
    });

    it('filters by vertical with chips and restores all', () => {
        render(
            <AddonOfferList
                offers={offers}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        const chips = screen.getByRole('group', { name: 'Filter add-ons by vertical' });
        expect(within(chips).getAllByRole('button')).toHaveLength(4);
        fireEvent.click(within(chips).getByRole('button', { name: 'Food & nightlife' }));
        expect(cardIds().sort()).toEqual(['addon-offer-multi', 'addon-offer-venue-cheap']);
        fireEvent.click(within(chips).getByRole('button', { name: 'All verticals' }));
        expect(cardIds()).toHaveLength(4);
    });

    it('shows no vertical chips when the store has a single vertical', () => {
        render(
            <AddonOfferList
                offers={[accommodation]}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        expect(screen.queryByRole('group', { name: 'Filter add-ons by vertical' })).toBeNull();
    });

    it('opens pre-filtered from ?vertical=<slug>', async () => {
        window.history.replaceState(null, '', '/es/mi-cuenta/complementos/?vertical=experience');
        render(
            <AddonOfferList
                offers={offers}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        await waitFor(() => expect(cardIds()).toEqual(['addon-offer-exp-dear']));
        expect(screen.getByRole('button', { name: 'Experiences' })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
    });

    it('opens pre-filtered from the legacy #addons-<slug> anchor of the cap links', async () => {
        window.history.replaceState(null, '', '/es/mi-cuenta/complementos/#addons-venue');
        render(
            <AddonOfferList
                offers={offers}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        await waitFor(() =>
            expect(cardIds().sort()).toEqual(['addon-offer-multi', 'addon-offer-venue-cheap'])
        );
    });

    it('says what the add-on covers in the catalog, not what the account holds', () => {
        render(
            <AddonOfferList
                offers={[{ ...multi, compatibleVerticals: ['venue'] }]}
                catalogVerticals={{ multi: ['accommodation', 'venue'] }}
                locale="en"
                t={t}
                onSelect={vi.fn()}
            />
        );
        expect(screen.getByTestId('addon-scope-applies')).toHaveTextContent(
            'Accommodation · Food & nightlife'
        );
    });
});
