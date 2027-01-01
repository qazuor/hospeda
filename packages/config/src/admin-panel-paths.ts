/**
 * @file admin-panel-paths.ts
 * @description The admin panel screens that emails and alerts link to, in one place
 * (HOS-4176). It is to the panel what `@repo/portal-routes` is to the owner portal.
 *
 * Pure: the panel URL comes in as an argument (callers pass `HOSPEDA_ADMIN_URL`) and nothing
 * here reads the environment, so an email template can import it.
 *
 * When a screen moves, its address changes here in the same PR. `menuPath` is the Spanish
 * name of the section and the entry in the panel menu (`apps/admin/src/config/ia`); an email
 * shows it when it has no link to offer. The panel is only in Spanish.
 */

/** Encodes one segment of an address. A link with a hole is worse than none, so it throws. */
function segment({ name, value }: { readonly name: string; readonly value: string }): string {
    if (value.trim() === '') throw new Error(`An admin panel address needs a value for ${name}`);
    return encodeURIComponent(value);
}

/** The panel screens that something outside the panel links to. */
export const ADMIN_PANEL_PATHS = {
    aiSettings: {
        path: () => '/ia/ajustes',
        menuPath: 'IA → Ajustes'
    },
    allianceLeads: {
        path: () => '/clientes/aliados/contactos',
        menuPath: 'Clientes y cobros → Contactos de aliados'
    },
    billingSettings: {
        path: () => '/clientes/ajustes-de-cobro',
        menuPath: 'Clientes y cobros → Ajustes de cobro'
    },
    cloudinaryUsage: {
        path: () => '/plataforma/cloudinary',
        menuPath: 'Plataforma → Cloudinary'
    },
    partner: {
        path: ({ id }: { readonly id: string }) =>
            `/clientes/aliados/${segment({ name: 'id', value: id })}`,
        menuPath: 'Clientes y cobros → Aliados'
    },
    pendingPhotos: {
        path: () => '/pendientes/fotos',
        menuPath: 'Pendientes → Fotos'
    },
    pendingReviews: {
        path: () => '/pendientes/resenas',
        menuPath: 'Pendientes → Reseñas'
    },
    pendingVideos: {
        path: () => '/pendientes/videos',
        menuPath: 'Pendientes → Videos'
    },
    proposedRefunds: {
        path: () => '/clientes/devoluciones',
        menuPath: 'Clientes y cobros → Devoluciones'
    },
    reconciliation: {
        path: () => '/clientes/conciliacion',
        menuPath: 'Clientes y cobros → Conciliación'
    },
    reconciliationMark: {
        path: ({ id }: { readonly id: string }) =>
            `/clientes/conciliacion/${segment({ name: 'id', value: id })}/events`,
        menuPath: 'Clientes y cobros → Conciliación'
    },
    subscription: {
        path: ({ id }: { readonly id: string }) =>
            `/clientes/suscripciones/${segment({ name: 'id', value: id })}`,
        menuPath: 'Clientes y cobros → Suscripciones'
    },
    subscriptions: {
        path: () => '/clientes/suscripciones',
        menuPath: 'Clientes y cobros → Suscripciones'
    },
    whatsappSpend: {
        path: () => '/ia/gasto-whatsapp',
        menuPath: 'IA → Gasto de WhatsApp'
    }
} as const;

/** The name of a panel screen. */
export type AdminPanelScreenName = keyof typeof ADMIN_PANEL_PATHS;

/** The screens whose address needs the id of the record it opens. */
export type AdminPanelScreenWithId = 'partner' | 'reconciliationMark' | 'subscription';

/** A screen with the values its address needs. */
export type AdminPanelTarget =
    | { readonly screen: Exclude<AdminPanelScreenName, AdminPanelScreenWithId> }
    | { readonly screen: AdminPanelScreenWithId; readonly id: string };

/** Narrows a target to one whose address needs the id it carries. */
function takesId(target: AdminPanelTarget): target is Extract<AdminPanelTarget, { id: string }> {
    return (
        target.screen === 'partner' ||
        target.screen === 'reconciliationMark' ||
        target.screen === 'subscription'
    );
}

/** Arguments of {@link buildAdminPanelUrl}. */
export interface BuildAdminPanelUrlArgs {
    /** Base URL of the panel (`HOSPEDA_ADMIN_URL`). A trailing slash is tolerated. */
    readonly adminUrl: string;
    /** The screen the link opens. */
    readonly target: AdminPanelTarget;
}

/**
 * Builds the absolute address of a panel screen.
 *
 * @param args - The base URL of the panel and the screen to open
 * @returns The address, with its values encoded
 *
 * @example
 * ```ts
 * buildAdminPanelUrl({
 *     adminUrl: 'https://admin.example.com',
 *     target: { screen: 'subscription', id }
 * });
 * ```
 */
export function buildAdminPanelUrl({ adminUrl, target }: BuildAdminPanelUrlArgs): string {
    const path = takesId(target)
        ? ADMIN_PANEL_PATHS[target.screen].path({ id: target.id })
        : ADMIN_PANEL_PATHS[target.screen].path();
    // A loop, not `/\/+$/`: the regex is quadratic on a long run of slashes.
    let end = adminUrl.length;
    while (adminUrl[end - 1] === '/') end -= 1;
    return `${adminUrl.slice(0, end)}${path}`;
}
