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
    pendingPhotos: ADMIN_PANEL_PATHS.pendingPhotos.path(),
    pendingReviews: ADMIN_PANEL_PATHS.pendingReviews.path(),
    pendingVideos: ADMIN_PANEL_PATHS.pendingVideos.path(),
    proposedRefunds: ADMIN_PANEL_PATHS.proposedRefunds.path(),
    reconciliation: ADMIN_PANEL_PATHS.reconciliation.path(),
    reconciliationMark: ADMIN_PANEL_PATHS.reconciliationMark.path({ id: ID }),
    subscription: ADMIN_PANEL_PATHS.subscription.path({ id: ID }),
    subscriptions: ADMIN_PANEL_PATHS.subscriptions.path(),
    whatsappSpend: ADMIN_PANEL_PATHS.whatsappSpend.path()
};

/** One pattern per page file of the panel: `ai/settings.tsx` matches `/ia/ajustes`. */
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
            aiSettings: '/ia/ajustes',
            allianceLeads: '/clientes/aliados/contactos',
            billingSettings: '/clientes/ajustes-de-cobro',
            cloudinaryUsage: '/plataforma/cloudinary',
            partner: `/clientes/aliados/${ID}`,
            pendingPhotos: '/pendientes/fotos',
            pendingReviews: '/pendientes/resenas',
            pendingVideos: '/pendientes/videos',
            proposedRefunds: '/clientes/devoluciones',
            reconciliation: '/clientes/conciliacion',
            reconciliationMark: `/clientes/conciliacion/${ID}/events`,
            subscription: `/clientes/suscripciones/${ID}`,
            subscriptions: '/clientes/suscripciones',
            whatsappSpend: '/ia/gasto-whatsapp'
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
            cloudinaryUsage: 'Plataforma → Cloudinary',
            partner: 'Clientes y cobros → Aliados',
            pendingPhotos: 'Pendientes → Fotos',
            pendingReviews: 'Pendientes → Reseñas',
            pendingVideos: 'Pendientes → Videos',
            proposedRefunds: 'Clientes y cobros → Devoluciones',
            reconciliation: 'Clientes y cobros → Conciliación',
            reconciliationMark: 'Clientes y cobros → Conciliación',
            subscription: 'Clientes y cobros → Suscripciones',
            subscriptions: 'Clientes y cobros → Suscripciones',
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
            `${ADMIN_URL}/ia/ajustes`
        );
    });

    it('should not repeat the slash when the panel URL ends with one or more', () => {
        for (const adminUrl of [`${ADMIN_URL}/`, `${ADMIN_URL}//`])
            expect(buildAdminPanelUrl({ adminUrl, target: { screen: 'allianceLeads' } })).toBe(
                `${ADMIN_URL}/clientes/aliados/contactos`
            );
    });

    it('should build an address with an id', () => {
        expect(
            buildAdminPanelUrl({ adminUrl: ADMIN_URL, target: { screen: 'subscription', id: ID } })
        ).toBe(`${ADMIN_URL}/clientes/suscripciones/${ID}`);
    });

    it('should encode the id', () => {
        const target = { screen: 'subscription', id: 'a/b?c#d e' } as const;
        expect(buildAdminPanelUrl({ adminUrl: ADMIN_URL, target })).toBe(
            `${ADMIN_URL}/clientes/suscripciones/a%2Fb%3Fc%23d%20e`
        );
    });

    it('should refuse an empty id', () => {
        const target = { screen: 'subscription', id: ' ' } as const;
        expect(() => buildAdminPanelUrl({ adminUrl: ADMIN_URL, target })).toThrow(/id/);
    });
});
