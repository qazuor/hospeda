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

    it('wraps the promo form in the kit Disclosure, whose summary keeps the island visible', () => {
        expect(promoIsland).toContain('<Disclosure summary={t(titleKey)}>');
    });

    it.each(['es', 'en', 'pt'])('%s defines the new discount and help copy', (locale) => {
        const copy = mine(locale) as Record<string, unknown> & { help: Record<string, string> };
        expect(String(copy.nextChargeDiscounted)).toContain('{{amount}}');
        expect(String(copy.nextChargeDiscounted)).toContain('{{date}}');
        expect(String(copy.discountEnds)).toContain('{{date}}');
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
