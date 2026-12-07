/**
 * @file suscripcion-touchups.test.ts
 * @description HOS-2694 source contracts for the Mi suscripción touch-ups that
 * Vitest cannot render (Astro pages): the help block, the receipts rows, the
 * stacking action row and the promo island staying hydratable inside a closed
 * disclosure. Copy parity across locales is asserted on the real JSON.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8');
const page = read('src/pages/[lang]/mi-cuenta/suscripcion/index.astro');
const receipts = read('src/components/account/ReceiptsList.astro');
const subscriptionsCss = read('src/components/account/MySubscriptions.module.css');
const promoIsland = read('src/components/account/PromoCodeRedeem.client.tsx');
const mine = (locale: string) =>
    (
        JSON.parse(
            readFileSync(
                resolve(__dirname, `../../../../packages/i18n/src/locales/${locale}/account.json`),
                'utf8'
            )
        ) as { subscription: { mine: Record<string, unknown> } }
    ).subscription.mine;

describe('mi-cuenta/suscripcion touch-ups — HOS-2694', () => {
    it('builds the WhatsApp help link server-side and renders nothing when it is null', () => {
        expect(page).toContain('const whatsappHref = getBrandPhoneWhatsAppUrl();');
        expect(page).toContain('{whatsappHref && (');
        expect(page).toContain("t('account.subscription.mine.help.title')");
        expect(page).toContain('<WhatsappIcon');
    });

    it('puts the help block after the trial promo block, last on the page', () => {
        expect(page.indexOf('data-testid="subscription-help"')).toBeGreaterThan(
            page.indexOf('data-testid="trial-promo-redeem"')
        );
    });

    it('leads each receipt row with date and amount, receipt number and concept second', () => {
        expect(receipts).toContain('formatNoticeInstant({ iso, locale })');
        expect(receipts).not.toContain('toLocaleDateString');
        expect(receipts.indexOf('data-testid="receipt-primary"')).toBeLessThan(
            receipts.indexOf('data-testid="receipt-secondary"')
        );
        expect(receipts).toMatch(
            /receipt-secondary[\s\S]*?account\.subscription\.receipts\.number/u
        );
    });

    it('stacks the action buttons full width on narrow cards', () => {
        expect(subscriptionsCss).toMatch(/container-type:\s*inline-size/u);
        expect(subscriptionsCss).toMatch(
            /@container \(width < 30rem\)[\s\S]*?flex-direction:\s*column/u
        );
    });

    it('HOS-2698 stretches every action trigger full width under the narrow container query', () => {
        const narrow = subscriptionsCss.slice(
            subscriptionsCss.indexOf('@container (width < 30rem)')
        );
        // «Dar de baja» is `.actions > astro-island > button`; «Pausar» and «Cambiar de plan»
        // sit one level deeper, inside the island's own <section>.
        for (const selector of [
            '.actions > :global(astro-island) > button',
            '.actions > :global(astro-island) > a',
            '.actions > :global(astro-island) > section > button',
            '.actions > :global(astro-island) > section > a'
        ]) {
            expect(narrow).toContain(selector);
        }
        expect(narrow).toMatch(/inline-size:\s*100%/u);
        expect(narrow).toMatch(/display:\s*flex/u);
    });

    it('HOS-2698 renders subscriptions, receipts and the help block inside the kit Section', () => {
        const subscriptions = read('src/components/account/MySubscriptions.astro');
        expect(subscriptions).toContain(
            `<Section title={t('account.subscription.mine.title')} helpId="section:suscripcion.plan">`
        );
        expect(receipts).toContain(
            `<Section title={t('account.subscription.receipts.title')} helpId="section:suscripcion.recibos">`
        );
        expect(page).toContain(
            `<Section title={t('account.subscription.mine.help.title')} helpId="section:suscripcion.ayuda">`
        );
        // e2e and the help block order depend on these hooks staying put.
        for (const testId of ['receipts-list', 'subscription-help', 'subscription-help-whatsapp']) {
            expect(page + receipts).toContain(`data-testid="${testId}"`);
        }
        // HOS-2713: the receipts live on the «Recibos» tab, not on this page.
        expect(page).not.toContain('receipt-section');
        expect(page).not.toContain('ReceiptsList');
        expect(page).not.toContain('ReceiptViewer');
        expect(page).toContain('data-testid="trial-promo-redeem"');
        expect(subscriptions).toContain('data-testid="my-subscription"');
    });

    it('HOS-2698 leads a discounted card with the next charge, a regular one with the price', () => {
        const subscriptions = read('src/components/account/MySubscriptions.astro');
        expect(subscriptions).toContain('emphasis={summary.emphasis}');
        // HOS-2697: the card's renewal/price lines are the SubscriptionNextCharge island. Prove it
        // is mounted in the card (a plain-text swap must fail) and that it emphasizes only the
        // amount of the localized sentence.
        expect(subscriptions).toContain(
            '<SubscriptionNextCharge client:load slot="money" initialRow={row} locale={locale} layout="tiles" />'
        );
        const island = read('src/components/account/SubscriptionNextCharge.client.tsx');
        expect(island).toContain('<strong>{nextChargeParts.amount}</strong>');
        expect(String(mine('es').nextChargeDiscounted)).toBe(
            'Próximo pago: {{amount}} el {{date}}, con tu descuento.'
        );
    });

    it('wraps the promo form in the kit Disclosure, whose summary keeps the island visible', () => {
        expect(promoIsland).toContain('<Disclosure summary={t(titleKey)}>');
    });

    it.each(['es', 'en', 'pt'])('%s defines the new discount and help copy', (locale) => {
        const copy = mine(locale) as Record<string, unknown> & { help: Record<string, string> };
        expect(String(copy.nextChargeDiscounted)).toContain('{{amount}}');
        expect(String(copy.nextChargeDiscounted)).toContain('{{date}}');
        expect(String(copy.listPrice)).toContain('{{cycle}}');
        expect(copy.help.title).toBeTruthy();
        expect(copy.help.body).toBeTruthy();
        expect(copy.help.whatsapp).toBeTruthy();
    });

    it('es copy values no longer use checkout, cortesía or payer jargon on this page', () => {
        const values: string[] = [];
        JSON.stringify(mine('es'), (_key, value: unknown) => {
            if (typeof value === 'string') values.push(value);
            return value;
        });
        expect(values.length).toBeGreaterThan(20);
        expect(values.join('\n')).not.toMatch(
            /checkout|cortes[ií]a|pagador|complementos recurrentes|Baja pedida/iu
        );
    });
});
