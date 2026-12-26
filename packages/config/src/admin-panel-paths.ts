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
        path: () => '/ai/settings',
        menuPath: 'Plataforma → Configuración IA'
    },
    allianceLeads: {
        path: () => '/platform/alliance-leads',
        menuPath: 'Catálogo → Leads de aliados'
    },
    cloudinaryUsage: {
        path: () => '/platform/ops/cloudinary',
        menuPath: 'Plataforma → Uso de Cloudinary'
    },
    subscription: {
        path: ({ id }: { readonly id: string }) =>
            `/billing/subscriptions/${segment({ name: 'id', value: id })}`,
        menuPath: 'Comercial → Suscripciones'
    },
    whatsappSpend: {
        path: () => '/ai/whatsapp-spend',
        menuPath: 'Plataforma → Gasto de WhatsApp'
    }
} as const;

/** The name of a panel screen. */
export type AdminPanelScreenName = keyof typeof ADMIN_PANEL_PATHS;

/** A screen with the values its address needs. */
export type AdminPanelTarget =
    | { readonly screen: Exclude<AdminPanelScreenName, 'subscription'> }
    | { readonly screen: 'subscription'; readonly id: string };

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
    const path =
        target.screen === 'subscription'
            ? ADMIN_PANEL_PATHS.subscription.path({ id: target.id })
            : ADMIN_PANEL_PATHS[target.screen].path();
    // A loop, not `/\/+$/`: the regex is quadratic on a long run of slashes.
    let end = adminUrl.length;
    while (adminUrl[end - 1] === '/') end -= 1;
    return `${adminUrl.slice(0, end)}${path}`;
}
