/** HOS-1979: the subscription page is wired as the Mercado Pago return screen. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/mi-cuenta/suscripcion/index.astro'),
    'utf8'
);

describe('mi-cuenta/suscripcion as the Mercado Pago return screen', () => {
    it('scrubs preapproval_id through the head-early slot', () => {
        expect(SOURCE).toContain('<StripMercadoPagoReturnParams slot="head-early" />');
    });

    it('reads the attempt status through the protected billing endpoint, never /admin', () => {
        expect(SOURCE).toContain('billingSubscriptionApi.read');
        expect(SOURCE).not.toContain('/admin/');
    });

    it('never forwards preapproval_id anywhere', () => {
        expect(SOURCE).not.toContain('preapproval_id');
    });

    it('mounts the return island only when our subscription id is present', () => {
        expect(SOURCE).toContain('{returnSubscriptionId && <SubscriptionReturn');
    });
});

describe('HOS-2767: the subscription card is out of reach while the payment is being checked', () => {
    it('lets the `hidden` attribute win over the sections stack display (AC-1)', () => {
        // The island toggles `hidden` on `[data-subscription-sections]`, but an author rule
        // `display: flex` beats the browser's `[hidden] { display: none }`, so without this rule
        // «Terminar el pago» and «Cancelar este intento» stayed on screen and clickable.
        expect(SOURCE).toMatch(/\.sub-page__sections\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
    });

    it('server-renders the sections hidden while the returning attempt is still pending (AC-1)', () => {
        // Before hydration nothing toggles the attribute: the first paint must already hide them.
        // The decision (pending, confirmed over a stale card, or a failed detail read over an
        // owned pending card) lives in resolveReturnCardState; the island starts from its status.
        expect(SOURCE).toMatch(
            /initialStatus: returnInitialStatus,\s*cardConfirmed: returnCardConfirmed,\s*hideSections: returnHidesSections\s*\} = resolveReturnCardState\(\{\s*returnStatus,\s*cardStatus: returnCardRow\?\.status \?\? null\s*\}\);/
        );
        expect(SOURCE).toContain('initialStatus={returnInitialStatus}');
        expect(SOURCE).not.toContain('initialStatus={returnStatus}');
        expect(SOURCE).toMatch(
            /<div data-subscription-sections class="sub-page__sections" hidden=\{returnHidesSections\}>/
        );
    });

    it('gives the visibility of the sections to the returning attempt alone (review AC-1)', () => {
        // Declined-signup notices render the same island; only the returning one may toggle.
        expect(SOURCE.match(/\bcontrolsSections\b/g)).toHaveLength(1);
        const owner = SOURCE.indexOf('controlsSections');
        const declined = SOURCE.indexOf('initialStatus="CHARGE_DECLINED"');
        expect(owner).toBeGreaterThan(-1);
        expect(owner).toBeLessThan(declined);
    });

    it('passes the card snapshot and the refreshed marker, never browser storage (review AC-2)', () => {
        expect(SOURCE).toContain('cardConfirmed={returnCardConfirmed}');
        expect(SOURCE).toContain('alreadyRefreshed={returnAlreadyRefreshed}');
        expect(SOURCE).toContain('parseReturnRefreshed({ search: Astro.url.search })');
    });
});
