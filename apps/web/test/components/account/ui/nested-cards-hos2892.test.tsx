/**
 * @file nested-cards-hos2892.test.tsx
 * @description HOS-2892: secondary cards nested in a kit Section. One shared tint recipe
 * (the Section defines `--subcard-*`, every nested card reads them with its old surface as
 * the fallback) and the three redesigned cards: the `feature` PlanSummary, the OptionCard
 * with icon tile and price footer, and the receipt row with its icon tile.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SubscriptionNextCharge } from '@/components/account/SubscriptionNextCharge.client';
import {
    IconTile,
    OptionCard,
    PlanSummary,
    PlanSummaryFact,
    StatusPill
} from '@/components/account/ui';
import { resolveMySubscriptionSummary } from '@/lib/billing/my-subscription-summary';
import { resolveSubscriptionVerticalIcon } from '@/lib/billing/subscription-vertical-icon';
import { createTranslations } from '@/lib/i18n';

vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { listMine: vi.fn() }
}));

const read = (path: string) => readFileSync(resolve(__dirname, '../../../../src', path), 'utf8');

describe('nested-card tint recipe', () => {
    it('the Section root defines the tint once, from the brand-primary alpha tokens', () => {
        const css = read('components/account/ui/Section.module.css');
        const root = css.slice(css.indexOf('.root {'), css.indexOf('}', css.indexOf('.root {')));
        expect(root).toContain('--subcard-bg: var(--brand-primary-a08);');
        expect(root).toContain('--subcard-border: var(--brand-primary-a20);');
        expect(root).toContain('--subcard-bg-hover: var(--brand-primary-a12);');
        // The Section's own surface stays the neutral card.
        expect(root).toContain('background-color: var(--core-card);');
    });

    it.each([
        ['components/account/ui/PlanSummary.module.css', '.root {'],
        ['components/account/ui/OptionCard.module.css', '.root {'],
        ['components/account/ui/ContentCard.module.css', '.card {'],
        ['components/account/ui/EntityCard.module.css', '.card {'],
        ['components/account/ui/ListingCard.module.css', '.card {'],
        ['components/account/ui/StatCard.module.css', '.card {'],
        ['components/account/ReceivedReviewsPanel.module.css', '.card {'],
        ['components/account/ReceiptsList.module.css', '.item {'],
        ['components/host/host-trades/ProviderPanels.module.css', '.row,\n.reviewCard {'],
        ['components/host/host-trades/DirectoryReviews.module.css', '.reviewCard {'],
        ['components/listing/TrafficStatsCards.module.css', '.card {'],
        ['components/venue/VenueMenuQrWidget.module.css', '.card {'],
        ['components/host/editor/PhotoSection.module.css', '.metadataPanel {']
    ])('%s reads the tint with its old surface as the fallback', (path, selector) => {
        const css = read(path);
        const start = css.indexOf(selector);
        expect(start).toBeGreaterThanOrEqual(0);
        const rule = css.slice(start, css.indexOf('}', start));
        expect(rule).toMatch(/background(-color)?: var\(--subcard-bg, var\(--core-card/u);
        expect(rule).toMatch(/border: 1px solid var\(--subcard-border, var\(--/u);
    });

    it('keeps the hover of an option card distinct from its resting tint', () => {
        const css = read('components/account/ui/OptionCard.module.css');
        const hover = css.slice(css.indexOf('.root:hover:not(:disabled) {'));
        expect(hover).toMatch(/border-color: var\(--focus-ring\);/u);
        expect(hover).toMatch(/background-color: var\(--subcard-bg-hover, var\(--core-card\)\);/u);
    });

    it('drops the brand from a disabled option card, its icon tile included', () => {
        const css = read('components/account/ui/OptionCard.module.css');
        expect(css).toMatch(/\.root:disabled \{[^}]*border-color: var\(--border\);/u);
        expect(css).toMatch(
            /\.root:disabled \[data-kit-icon-tile\] \{[^}]*color: var\(--core-muted-foreground\);/u
        );
    });

    it('hides an empty subscription footer by its controls, not by the presence of an island', () => {
        // An island that renders null (SubscriptionCancel without a preview) stays in the
        // DOM, so keying the rule on astro-island drew an empty hairline.
        const css = read('components/account/MySubscriptions.module.css');
        expect(css).toContain('.footer:not(:has(button, a, details)) {');
        expect(css).not.toMatch(/\.footer:not\(:has\([^)]*astro-island/u);
    });
});

describe('IconTile', () => {
    it('is decorative and carries its icon', () => {
        const { container } = render(
            <IconTile size="md">
                <span data-testid="icon" />
            </IconTile>
        );
        const tile = container.querySelector('[data-kit-icon-tile]');
        expect(tile).toHaveAttribute('aria-hidden', 'true');
        expect(within(tile as HTMLElement).getByTestId('icon')).toBeInTheDocument();
    });
});

describe('PlanSummary variant="feature"', () => {
    it('draws the icon tile, name, scope and status, money tiles, extra facts and the body', () => {
        render(
            <PlanSummary
                variant="feature"
                name="Básico"
                icon={<span data-testid="icon" />}
                scope="Alojamiento"
                status={<StatusPill tone="success">Activa</StatusPill>}
                price="$ 18.000 por mes"
                priceLabel="Precio"
                renewal="6 de enero de 2027, por $ 18.000"
                renewalLabel="Próximo cobro"
                facts={<PlanSummaryFact label="Servicio hasta">1 de febrero</PlanSummaryFact>}
            >
                <p>Aviso</p>
            </PlanSummary>
        );
        const article = screen.getByRole('article');
        expect(article).toHaveAttribute('data-variant', 'feature');
        expect(within(article).getByRole('heading', { level: 3, name: 'Básico' })).toBeVisible();
        expect(article.querySelector('[data-kit-icon-tile] [data-testid="icon"]')).not.toBeNull();
        expect([...article.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
            'Alojamiento',
            '$ 18.000 por mes',
            '6 de enero de 2027, por $ 18.000',
            '1 de febrero',
            'Aviso'
        ]);
        for (const label of ['Precio', 'Próximo cobro', 'Servicio hasta', 'Activa']) {
            expect(within(article).getByText(label)).toBeInTheDocument();
        }
    });

    it('leads with the renewal tile when the next charge is discounted', () => {
        render(
            <PlanSummary
                variant="feature"
                name="Plan"
                emphasis="renewal"
                price="$ 18.000 por mes"
                priceLabel="Precio normal"
                renewal="29 de diciembre, por $ 14.300,00"
                renewalLabel="Próximo pago, con tu descuento"
            />
        );
        const values = [...screen.getByRole('article').querySelectorAll('p')];
        expect(values.map((p) => p.textContent)).toEqual([
            '29 de diciembre, por $ 14.300,00',
            '$ 18.000 por mes'
        ]);
        expect(values[0]?.parentElement).toHaveAttribute('data-lead');
        expect(values[1]?.parentElement).not.toHaveAttribute('data-lead');
    });

    it('draws no facts block without money or facts, and the default variant stays as it was', () => {
        const { rerender } = render(
            <PlanSummary
                variant="feature"
                name="Plan"
            />
        );
        expect(screen.getByRole('article').querySelectorAll('p')).toHaveLength(0);
        rerender(
            <PlanSummary
                name="Plan"
                icon={<span data-testid="icon" />}
                price="$ 1"
            />
        );
        expect(screen.getByRole('article')).not.toHaveAttribute('data-variant');
        // `icon` is a feature-only slot.
        expect(screen.queryByTestId('icon')).toBeNull();
    });
});

describe('SubscriptionNextCharge layout="tiles"', () => {
    const row = {
        id: '123e4567-e89b-42d3-a456-426614174000',
        vertical: 'accommodation',
        status: 'ACTIVE',
        paymentMethod: 'CARD',
        serviceEndsAt: null,
        graceEndsAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        paidAfterCancellation: null,
        pause: null,
        succession: null,
        promo: null,
        plan: { slug: 'test', name: 'Test', amount: 1800000, currency: 'ARS', cycle: 'monthly' },
        nextCharge: { at: '2027-01-06T03:00:00.000Z', amount: 1800000, currency: 'ARS' }
    } as const;

    it('renders price and next charge as labelled tiles, keeping both testids', () => {
        render(
            <PlanSummary
                variant="feature"
                name="Básico"
                money={
                    <SubscriptionNextCharge
                        initialRow={row}
                        locale="es"
                        layout="tiles"
                    />
                }
            />
        );
        expect(screen.getByText('Precio')).toBeInTheDocument();
        expect(screen.getByText('Próximo cobro')).toBeInTheDocument();
        expect(screen.getByTestId('my-subscription-price')).toHaveTextContent('por mes');
        const next = screen.getByTestId('my-subscription-next-charge');
        expect(next).toHaveTextContent(/, por \$/u);
        expect(next).toHaveAttribute('aria-live', 'polite');
    });

    it('the resolver labels a discounted next charge and keeps the list price apart', () => {
        const { t } = createTranslations('es');
        const discounted = {
            ...row,
            promo: { endsAt: null },
            nextCharge: { ...row.nextCharge, amount: 1430000 }
        };
        const { facts } = resolveMySubscriptionSummary({ row: discounted, locale: 'es', t });
        expect(facts.priceLabel).toBe('Precio normal');
        expect(facts.priceValue).toMatch(/por mes$/u);
        expect(facts.nextChargeLabel).toBe('Próximo pago, con tu descuento');
        expect(facts.nextChargeValue).toMatch(/, por \$\s14\.300,00$/u);
    });
});

describe('OptionCard icon and footer', () => {
    it('draws the icon tile and the footer inside the one native button', async () => {
        const user = userEvent.setup({ delay: null });
        const onClick = vi.fn();
        render(
            <OptionCard
                title="Pack de fotos"
                description="Suma 20 fotos"
                icon={<span data-testid="icon" />}
                footer="$ 5.000 · Cada mes"
                badge={<StatusPill tone="success">Activo</StatusPill>}
                data-testid="addon-offer-1"
                onClick={onClick}
            />
        );
        const card = screen.getByTestId('addon-offer-1');
        expect(card.tagName).toBe('BUTTON');
        expect(card.querySelector('[data-kit-icon-tile]')).toHaveAttribute('aria-hidden', 'true');
        expect(card).toHaveTextContent('$ 5.000 · Cada mes');
        expect(card).toHaveTextContent('Activo');
        expect(screen.getByRole('button', { name: /Pack de fotos/u })).toBe(card);
        await user.click(card);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('a disabled card with icon and footer still cannot be activated', async () => {
        const user = userEvent.setup({ delay: null });
        const onClick = vi.fn();
        render(
            <OptionCard
                title="Destacado"
                icon={<span />}
                footer="$ 1"
                disabled
                onClick={onClick}
            />
        );
        const card = screen.getByRole('button', { name: /Destacado/u });
        expect(card).toBeDisabled();
        await user.click(card);
        expect(onClick).not.toHaveBeenCalled();
    });
});

describe('vertical icons', () => {
    it('resolves every business vertical and falls back for an unknown one', () => {
        const known = ['accommodation', 'venue', 'experience', 'tourist', 'partner'].map(
            (vertical) => resolveSubscriptionVerticalIcon({ vertical })
        );
        expect(new Set(known).size).toBe(5);
        const unknown = resolveSubscriptionVerticalIcon({ vertical: 'nope' });
        expect(known).not.toContain(unknown);
    });
});

describe('redesigned call sites (source)', () => {
    it('MySubscriptions mounts the feature card with icon, money tiles, service end and footer', () => {
        const source = read('components/account/MySubscriptions.astro');
        expect(source).toContain(
            '<PlanSummary name={summary.title} emphasis={summary.emphasis} variant="feature">'
        );
        expect(source).toContain('<VerticalIcon slot="icon" size={20} aria-hidden="true" />');
        expect(source).toMatch(/<PlanSummaryFact slot="facts"[^>]*facts\.serviceEnds/u);
        const footer = source.slice(source.indexOf('<div class={styles.footer}>'));
        expect(footer.indexOf('data-testid="my-subscription-actions"')).toBeGreaterThan(0);
        expect(footer.indexOf('<PromoCodeRedeem')).toBeGreaterThan(
            footer.indexOf('<SubscriptionCancel')
        );
    });

    it('the receipt row leads with a document icon tile and keeps its testids', () => {
        const source = read('components/account/ReceiptsList.astro');
        expect(source).toContain(
            '<IconTile><ReceiptIcon size={20} aria-hidden="true" /></IconTile>'
        );
        for (const testId of [
            'receipt-row',
            'receipt-primary',
            'receipt-secondary',
            'receipt-view'
        ]) {
            expect(source).toContain(`data-testid="${testId}"`);
        }
    });
});
