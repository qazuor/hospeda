/**
 * @file nested-cards-hos2892.guard.test.ts
 * @description HOS-2892: secondary cards nested in a kit Section, the source contracts.
 * One shared tint recipe (the Section defines `--subcard-*`, every nested card reads them
 * with its old surface as the fallback) and the redesigned call sites. The rendered cards
 * live in `nested-cards-hos2892.test.tsx`; HOS-2799 T-7.6 split this half out so it runs
 * in the `static` vitest project without jsdom.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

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
