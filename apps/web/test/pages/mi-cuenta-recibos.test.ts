/**
 * @file mi-cuenta-recibos.test.ts
 * @description HOS-2713 source contracts for the «Recibos» tab and for the old `?recibo=` link,
 * which Vitest cannot render as Astro pages.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8');
const recibos = read('src/pages/[lang]/mi-cuenta/recibos/index.astro');
const plan = read('src/pages/[lang]/mi-cuenta/suscripcion/index.astro');
const list = read('src/components/account/ReceiptsList.astro');
const tabs = read('src/components/account/SubscriptionTabs.astro');
const direct = read('src/pages/[lang]/mi-cuenta/recibos/[receiptId].astro');

describe('«Recibos» tab page', () => {
    it('shares the H1 and the sidebar item of «Suscripción» and marks its own tab', () => {
        expect(recibos).toContain('activeSection="suscripcion"');
        expect(recibos).toContain("t('account.pages.subscription.title'");
        expect(recibos).toContain('current="receipts"');
        expect(recibos).toContain('showAddons={tabs.showAddons} showReceipts={tabs.showReceipts}');
        expect(recibos).toContain('hasReceipts: (ownReceipts?.length ?? 0) > 0');
        expect(recibos).toContain('hasBillingPresence({ userId: user.id, cookieHeader })');
    });

    it('sends a visitor without a session to sign in and returns here afterwards', () => {
        expect(recibos).toContain('buildLoginRedirect({ locale, currentUrl:');
    });

    it('reads the list and tells a failed read apart from an empty one', () => {
        expect(recibos).toContain('billingSubscriptionApi.listReceipts({ cookieHeader })');
        expect(recibos).toMatch(/catch \{\s*return null;/u);
        expect(list).toContain('receipts === null');
        expect(list).toContain('<PageLoadError client:load');
        expect(list).toContain('receipts.length === 0');
        expect(list).toContain('<EmptyState');
    });

    it('lists the three tabs in order, each pointing at its own page', () => {
        const order = ['mi-cuenta/suscripcion', 'mi-cuenta/complementos', 'mi-cuenta/recibos'];
        const positions = order.map((path) => tabs.indexOf(`path: '${path}'`));
        expect(positions.every((position) => position > -1)).toBe(true);
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    });
});

describe('«Ver» and «Descargar» on each row', () => {
    it('opens the PDF in a new tab through a link, not a script', () => {
        expect(list).toContain('buildReceiptPdfUrl({ locale, receiptId: receipt.id })');
        expect(list).toMatch(/<LinkButton[\s\S]*?\bexternal\b/u);
        expect(list).toContain('account.ui.opensInNewTab');
    });

    it('mounts the download island on idle with the receipt id and number', () => {
        expect(list).toContain('<ReceiptDownloadButton client:idle receiptId={receipt.id}');
        expect(list).toContain('receiptNumber={receipt.receiptNumber}');
    });
});

describe('«Recibos» page reads', () => {
    it('reads the list and the billing presence together', () => {
        expect(recibos).toMatch(/Promise\.all\(\[\s*readReceipts\(\),\s*hasBillingPresence/u);
    });
});

describe('the Plan page no longer hosts receipts', () => {
    it('drops the receipt section, the list and the viewer island', () => {
        expect(plan).not.toContain('receipt-section');
        expect(plan).not.toContain('ReceiptsList');
        expect(plan).not.toContain('ReceiptViewer');
        expect(plan).not.toContain('listReceipts');
    });

    it('redirects an old ?recibo= link to the Recibos tab before reading anything', () => {
        expect(plan).toContain("Astro.url.searchParams.has('recibo')");
        expect(plan).toContain('return Astro.redirect(buildReceiptsTabUrl({ locale }));');
        expect(plan.indexOf("searchParams.has('recibo')")).toBeLessThan(
            plan.indexOf('billingSubscriptionApi.listMine')
        );
    });

    it('keeps the receipt page the fallback viewer, now backed by the tab', () => {
        expect(direct).toContain('buildReceiptsTabUrl({ locale })');
    });
});

describe('ex-subscribers keep their receipts (HOS-2713)', () => {
    it('renders the Recibos page with no billing guard or redirect', () => {
        expect(recibos).not.toContain('Astro.redirect(buildUrl');
        expect(recibos).not.toMatch(/if \(!billingPresence\)/u);
    });

    it('lets the Plan page add the receipts read only when billing presence is missing', () => {
        expect(plan).toContain('billingPresence ? false : await readHasReceipts({ cookieHeader })');
        expect(plan).toContain('showReceipts={tabs.showReceipts}');
    });
});
