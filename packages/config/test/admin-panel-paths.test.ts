import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    ADMIN_PANEL_PATHS,
    type AdminPanelScreenName,
    buildAdminPanelUrl
} from '../src/admin-panel-paths';

const ADMIN_URL = 'https://admin.example.com';
const ID = '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d11';

/** The address of every screen, with a value in place of each parameter. */
const PATHS: Readonly<Record<AdminPanelScreenName, string>> = {
    aiSettings: ADMIN_PANEL_PATHS.aiSettings.path(),
    allianceLeads: ADMIN_PANEL_PATHS.allianceLeads.path(),
    billingSettings: ADMIN_PANEL_PATHS.billingSettings.path(),
    cloudinaryUsage: ADMIN_PANEL_PATHS.cloudinaryUsage.path(),
    partner: ADMIN_PANEL_PATHS.partner.path({ id: ID }),
    proposedRefunds: ADMIN_PANEL_PATHS.proposedRefunds.path(),
    reconciliation: ADMIN_PANEL_PATHS.reconciliation.path(),
    reconciliationMark: ADMIN_PANEL_PATHS.reconciliationMark.path({ id: ID }),
    subscription: ADMIN_PANEL_PATHS.subscription.path({ id: ID }),
    whatsappSpend: ADMIN_PANEL_PATHS.whatsappSpend.path()
};

/** One pattern per page file of the panel: `ai/settings.tsx` matches `/ai/settings`. */
const PANEL_PAGES: readonly RegExp[] = readdirSync(
    resolve(import.meta.dirname, '../../../apps/admin/src/routes/_authed'),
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

describe('ADMIN_PANEL_PATHS (HOS-4176)', () => {
    it('should keep the current address of each screen', () => {
        expect(PATHS).toEqual({
            aiSettings: '/ai/settings',
            allianceLeads: '/platform/alliance-leads',
            billingSettings: '/billing/settings',
            cloudinaryUsage: '/platform/ops/cloudinary',
            partner: `/partners/${ID}`,
            proposedRefunds: '/billing/reconciliation/refunds',
            reconciliation: '/billing/reconciliation',
            reconciliationMark: `/billing/reconciliation/${ID}/events`,
            subscription: `/billing/subscriptions/${ID}`,
            whatsappSpend: '/ai/whatsapp-spend'
        });
    });

    it('should name each screen as the panel menu does', () => {
        const names = Object.entries(ADMIN_PANEL_PATHS).map(([screen, { menuPath }]) => [
            screen,
            menuPath
        ]);
        expect(Object.fromEntries(names)).toEqual({
            aiSettings: 'IA → Ajustes',
            allianceLeads: 'Clientes y cobros → Contactos de aliados',
            billingSettings: 'Clientes y cobros → Ajustes de cobro',
            cloudinaryUsage: 'Plataforma → Uso de Cloudinary',
            partner: 'Clientes y cobros → Aliados',
            proposedRefunds: 'Clientes y cobros → Devoluciones',
            reconciliation: 'Clientes y cobros → Conciliación',
            reconciliationMark: 'Clientes y cobros → Conciliación',
            subscription: 'Clientes y cobros → Suscripciones',
            whatsappSpend: 'IA → Gasto de WhatsApp'
        });
    });

    it.each(Object.entries(PATHS))('should point %s to a page of the panel', (screen, path) => {
        expect(
            PANEL_PAGES.some((page) => page.test(path)),
            `packages/config/src/admin-panel-paths.ts: ${screen} points to ${path}, which is not a page of the panel`
        ).toBe(true);
    });
});

describe('buildAdminPanelUrl', () => {
    it('should join the panel URL and the address', () => {
        expect(buildAdminPanelUrl({ adminUrl: ADMIN_URL, target: { screen: 'aiSettings' } })).toBe(
            `${ADMIN_URL}/ai/settings`
        );
    });

    it('should not repeat the slash when the panel URL ends with one or more', () => {
        for (const adminUrl of [`${ADMIN_URL}/`, `${ADMIN_URL}//`])
            expect(buildAdminPanelUrl({ adminUrl, target: { screen: 'allianceLeads' } })).toBe(
                `${ADMIN_URL}/platform/alliance-leads`
            );
    });

    it('should build an address with an id', () => {
        expect(
            buildAdminPanelUrl({ adminUrl: ADMIN_URL, target: { screen: 'subscription', id: ID } })
        ).toBe(`${ADMIN_URL}/billing/subscriptions/${ID}`);
    });

    it('should encode the id', () => {
        const target = { screen: 'subscription', id: 'a/b?c#d e' } as const;
        expect(buildAdminPanelUrl({ adminUrl: ADMIN_URL, target })).toBe(
            `${ADMIN_URL}/billing/subscriptions/a%2Fb%3Fc%23d%20e`
        );
    });

    it('should refuse an empty id', () => {
        const target = { screen: 'subscription', id: ' ' } as const;
        expect(() => buildAdminPanelUrl({ adminUrl: ADMIN_URL, target })).toThrow(/id/);
    });
});
