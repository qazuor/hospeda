/**
 * Admin panel links of the internal billing emails (HOS-4175).
 *
 * The address and the menu sentence of every staff email must come from
 * `ADMIN_PANEL_PATHS` (@repo/config): with a configured admin URL the link opens
 * exactly the screen it opened before the map existed — the map names addresses,
 * it never moves screens — and without one the sentence names the section and the
 * entry as the panel menu shows them today.
 *
 * The catalog samples of the admin notifications carry an `adminUrl` too: every
 * one of them must point at a route that exists in the panel.
 *
 * @module test/templates/admin-panel-links.test
 */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_PANEL_PATHS, buildAdminPanelUrl } from '@repo/config';
import { configureEmailAssets, resetEmailAssets } from '@repo/email';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOTIFICATION_ADMIN_ENTRIES } from '../../src/catalog/entries/notification-admin.js';
import { renderEmailCatalogScenario } from '../../src/catalog/index.js';
import { SAMPLE_ADMIN_URL } from '../../src/catalog/sample-data.js';
import type { EmailCatalogRenderDeps } from '../../src/catalog/types.js';
import { DuplicateChargeDetected } from '../../src/templates/billing/duplicate-charge-detected.js';
import { ManualInstallmentUnpaid } from '../../src/templates/billing/manual-installment-unpaid.js';
import { MarkEscalated } from '../../src/templates/billing/mark-escalated.js';
import { ProviderWatchAlert } from '../../src/templates/billing/provider-watch-alert.js';
import type { ReconciliationSummaryContext } from '../../src/templates/billing/reconciliation-summary-enrichment.js';
import {
    reconciliationAdminHref,
    SummaryItemBlock
} from '../../src/templates/billing/reconciliation-summary-rows.js';
import { RevocationRefundFailed } from '../../src/templates/billing/revocation-refund-failed.js';

const ADMIN_URL = 'https://admin.hospeda.example';
const SUBSCRIPTION_ID = '00000000-0000-4000-8000-0000000000b1';
const PARTNER_ID = '00000000-0000-4000-8000-0000000000c1';
const MARK_ID = '00000000-0000-4000-8000-0000000000d1';

/** One pattern per page file of the panel: `billing/settings.tsx` matches `/billing/settings`. */
const PANEL_PAGES: readonly RegExp[] = readdirSync(
    resolve(import.meta.dirname, '../../../../apps/admin/src/routes/_authed'),
    { recursive: true, encoding: 'utf8' }
)
    .filter((file) => file.endsWith('.tsx') && !/(^|\/)-|\.test\.|__tests__/.test(file))
    .map((file) => {
        const segments = file
            .slice(0, -'.tsx'.length)
            .split(/[/.]/)
            .filter((part) => part !== 'index')
            .map((part) => (part.startsWith('$') ? '[^/]+' : part.replace(/_$/, '')));
        return new RegExp(`^/${segments.join('/')}$`);
    });

/** Asserts a path is a page of the panel. */
function expectPanelPage(path: string): void {
    expect(
        PANEL_PAGES.some((page) => page.test(path)),
        `${path} is not a page of the panel`
    ).toBe(true);
}

/** Decoded `href` values of every `<a>` of a rendered mail, in order. */
function hrefsOf(html: string): readonly string[] {
    return [...html.matchAll(/<a\s(?:[^>]*?\s)?href="([^"]*)"/gi)].map((match) =>
        (match[1] ?? '').replaceAll('&amp;', '&')
    );
}

const contextWithPartner: ReconciliationSummaryContext = {
    adminUrl: ADMIN_URL,
    subscriptions: new Map([
        [
            SUBSCRIPTION_ID,
            {
                holderName: 'Ana Pérez',
                holderEmail: null,
                vertical: 'partner',
                planName: null,
                cycle: null,
                amountMinor: null,
                currency: null,
                status: 'ACTIVE',
                listingNames: [],
                partner: { id: PARTNER_ID, name: 'Aliado de ejemplo' }
            }
        ]
    ]),
    addonInstances: new Map(),
    openMarks: new Map()
};

describe('billing staff emails take their panel address from ADMIN_PANEL_PATHS (HOS-4175)', () => {
    describe('ManualInstallmentUnpaid', () => {
        const base = {
            manualPaymentId: 'manual-1',
            subscriptionId: SUBSCRIPTION_ID,
            vertical: 'partner',
            periodStart: '2026-09-03T12:00:00.000Z',
            openedAt: '2026-09-04T12:00:00.000Z',
            firstInstallment: false
        } as const;

        it('opens the subscription screen and the partner screen it always opened', () => {
            const html = renderToStaticMarkup(
                ManualInstallmentUnpaid({
                    ...base,
                    adminUrl: ADMIN_URL,
                    context: contextWithPartner
                })
            );
            const hrefs = hrefsOf(html);
            const subscriptionHref = `${ADMIN_URL}/billing/subscriptions/${SUBSCRIPTION_ID}`;
            const partnerHref = `${ADMIN_URL}/partners/${PARTNER_ID}`;
            expect(hrefs).toContain(subscriptionHref);
            expect(hrefs).toContain(partnerHref);
            expectPanelPage('/billing/subscriptions/$subscriptionId');
            expectPanelPage('/partners/$id');
        });

        it('names the menu entry when there is no admin URL', () => {
            const html = renderToStaticMarkup(
                ManualInstallmentUnpaid({ ...base, context: contextWithPartner })
            );
            expect(html).not.toContain('class="hospeda-btn"');
            expect(html).toContain(
                `Lo encontrás en el panel de administración: ${ADMIN_PANEL_PATHS.subscription.menuPath}.`
            );
        });
    });

    describe('MarkEscalated', () => {
        const base = {
            markId: MARK_ID,
            subjectType: 'subscription',
            subjectId: SUBSCRIPTION_ID,
            reason: 'REEMBOLSO_POR_CONFIRMAR',
            placedAt: '2026-09-01T12:00:00.000Z',
            escalatedAt: '2026-09-10T12:00:00.000Z',
            escalationDays: 7
        } as const;

        it('opens the mark events screen it always opened', () => {
            const html = renderToStaticMarkup(MarkEscalated({ ...base, adminUrl: ADMIN_URL }));
            expect(hrefsOf(html)).toContain(
                `${ADMIN_URL}/billing/reconciliation/${MARK_ID}/events`
            );
        });

        it('names the menu entry when there is no admin URL', () => {
            const html = renderToStaticMarkup(MarkEscalated(base));
            expect(html).not.toContain('class="hospeda-btn"');
            expect(html).toContain(ADMIN_PANEL_PATHS.reconciliationMark.menuPath);
        });
    });

    describe('DuplicateChargeDetected', () => {
        const base = {
            markId: MARK_ID,
            subjectType: 'subscription',
            subjectId: SUBSCRIPTION_ID,
            reason: 'COBRO_DUPLICADO',
            openedAt: '2026-09-01T12:00:00.000Z',
            paymentId: null
        } as const;

        it('opens the mark events screen it always opened', () => {
            const html = renderToStaticMarkup(
                DuplicateChargeDetected({ ...base, adminUrl: ADMIN_URL })
            );
            expect(hrefsOf(html)).toContain(
                `${ADMIN_URL}/billing/reconciliation/${MARK_ID}/events`
            );
        });

        it('names the menu entry when there is no admin URL', () => {
            const html = renderToStaticMarkup(DuplicateChargeDetected(base));
            expect(html).not.toContain('class="hospeda-btn"');
            expect(html).toContain(ADMIN_PANEL_PATHS.reconciliationMark.menuPath);
        });
    });

    describe('RevocationRefundFailed', () => {
        const base = {
            refundId: 'refund-1',
            refundReason: 'REVOCATION',
            sourceKind: 'payment',
            sourceId: 'pay-1',
            subjectType: 'subscription',
            subjectId: SUBSCRIPTION_ID,
            amountMinor: 25_000,
            currency: 'ARS',
            failedAt: '2026-10-01T00:00:00.000Z'
        } as const;

        it('opens the proposed refunds screen it always opened', () => {
            const html = renderToStaticMarkup(
                RevocationRefundFailed({ ...base, adminUrl: ADMIN_URL })
            );
            expect(hrefsOf(html)).toContain(`${ADMIN_URL}/billing/reconciliation/refunds`);
        });

        it('names the menu entry when there is no admin URL', () => {
            const html = renderToStaticMarkup(RevocationRefundFailed(base));
            expect(html).not.toContain('class="hospeda-btn"');
            expect(html).toContain(ADMIN_PANEL_PATHS.proposedRefunds.menuPath);
        });
    });

    describe('reconciliation summary items', () => {
        const item = {
            key: 'REEMBOLSO_POR_CONFIRMAR|x',
            lead: 'Marca de conciliación',
            rows: []
        } as const;

        it('links the reconciliation list and one mark events screen, as before', () => {
            expect(reconciliationAdminHref(contextWithPartner)).toBe(
                `${ADMIN_URL}/billing/reconciliation`
            );
            expect(reconciliationAdminHref(contextWithPartner, MARK_ID)).toBe(
                `${ADMIN_URL}/billing/reconciliation/${MARK_ID}/events`
            );
            const html = renderToStaticMarkup(
                SummaryItemBlock({
                    item: {
                        ...item,
                        href: reconciliationAdminHref(contextWithPartner, MARK_ID)
                    },
                    first: true
                })
            );
            expect(hrefsOf(html)).toContain(
                `${ADMIN_URL}/billing/reconciliation/${MARK_ID}/events`
            );
        });

        it('links nothing when there is no admin URL', () => {
            expect(reconciliationAdminHref(undefined, MARK_ID)).toBeUndefined();
        });
    });

    describe('ProviderWatchAlert', () => {
        const base = {
            account: 'production',
            finishedAt: '2026-09-04T12:00:00.000Z',
            alerts: [
                {
                    measurementId: 'm-1',
                    kind: 'value_changed',
                    expected: '10',
                    obtained: '11',
                    details: []
                }
            ]
        } as const;

        it('opens the billing settings screen it always opened', () => {
            const html = renderToStaticMarkup(ProviderWatchAlert({ ...base, adminUrl: ADMIN_URL }));
            expect(hrefsOf(html)).toContain(`${ADMIN_URL}/billing/settings`);
        });

        it('names the menu entry when there is no admin URL', () => {
            const html = renderToStaticMarkup(ProviderWatchAlert(base));
            expect(html).not.toContain('class="hospeda-btn"');
            expect(html).toContain(
                `Lo encontrás en el panel de administración: ${ADMIN_PANEL_PATHS.billingSettings.menuPath}.`
            );
        });
    });

    describe('catalog samples of the admin notifications', () => {
        beforeAll(() => {
            configureEmailAssets({ siteUrl: 'https://hospeda.example' });
        });

        afterAll(() => {
            resetEmailAssets();
        });

        const deps: EmailCatalogRenderDeps = {
            siteUrl: 'https://hospeda.example',
            outboxRenderer: () => {
                throw new Error('outbox renders are covered in apps/api');
            }
        };

        it('points every adminUrl sample at a route that exists in the panel', async () => {
            const rendered: { readonly label: string; readonly hrefs: readonly string[] }[] = [];
            for (const entry of NOTIFICATION_ADMIN_ENTRIES) {
                for (const scenario of entry.scenarios) {
                    const { html } = await renderEmailCatalogScenario({
                        key: entry.key,
                        scenarioId: scenario.id,
                        deps
                    });
                    rendered.push({
                        label: `${entry.id}/${scenario.id}`,
                        hrefs: hrefsOf(html).filter((href) => href.startsWith(SAMPLE_ADMIN_URL))
                    });
                }
            }
            const withAdminLink = rendered.filter(({ hrefs }) => hrefs.length > 0);
            expect(withAdminLink.length).toBeGreaterThanOrEqual(4);
            for (const { hrefs } of withAdminLink) {
                for (const href of hrefs) expectPanelPage(href.slice(SAMPLE_ADMIN_URL.length));
            }
        });

        it('takes the lead and WhatsApp spend samples from the map', async () => {
            for (const entry of NOTIFICATION_ADMIN_ENTRIES) {
                if (entry.id !== 'admin_lead_received' && entry.id !== 'whatsapp_spend_alert')
                    continue;
                for (const scenario of entry.scenarios) {
                    const { html } = await renderEmailCatalogScenario({
                        key: entry.key,
                        scenarioId: scenario.id,
                        deps
                    });
                    const screen =
                        entry.id === 'admin_lead_received' ? 'allianceLeads' : 'whatsappSpend';
                    expect(hrefsOf(html)).toContain(
                        buildAdminPanelUrl({
                            adminUrl: SAMPLE_ADMIN_URL,
                            target: { screen }
                        })
                    );
                }
            }
        });
    });
});
