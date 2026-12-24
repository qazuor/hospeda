/**
 * @file account-nav-tabs.ts
 * @description The four tabs of the account bottom bar (HOS-2756 section 6.4)
 * and the static map from every account section to the tab that stays
 * highlighted inside it.
 *
 * Pure: no `Astro`, no session read. `AccountLayout` reads the session facts and
 * hands them in, so every page that renders the bar stays session-blind.
 *
 * The decision is made from nav GROUPS and PERMISSIONS only, never from a role
 * (`check-role-never-decides`). The groups already carry the permission gating
 * of the nav model, so «has a business group» is the same answer the sidebar
 * gives.
 *
 * @module lib/account-nav-tabs
 */

import { PermissionEnum } from '@repo/schemas';
import {
    OWNER_LIST_VERTICALS,
    ownerListSectionKey,
    ownerReviewsSectionKey
} from '@/lib/listing/owner-list-vertical';

/** Identifier of one of the four tabs. */
export type AccountTabId = 'home' | 'business' | 'trips' | 'profile';

/** One tab of the bar. */
export interface AccountTab {
    /** Stable id: drives the icon, the test selector and the active match. */
    readonly id: AccountTabId;
    /** i18n key of the tab word. */
    readonly labelKey: string;
    /** Path under the locale (no leading slash), like the nav config hrefs. */
    readonly path: string;
}

/** Group ids that make the business tab appear (partner comes from `ownsPartner`). */
const BUSINESS_GROUP_IDS_FOR_TAB: ReadonlySet<string> = new Set([
    'anfitrion',
    'comercio-venue',
    'comercio-experience',
    'proveedor'
]);

/** Id of the editorial group («Mi contenido» when it is the only one). */
const EDITORIAL_GROUP_ID = 'editorial';

/** Input of {@link buildAccountTabs}. */
export interface BuildAccountTabsInput {
    /** The visible nav groups (`AccountNavModel.groups`); only their ids are read. */
    readonly groups: readonly { readonly group: { readonly id: string } }[];
    /** The session's effective permissions. Absent reads as none (fail-closed). */
    readonly permissions?: readonly string[];
    /** Row-ownership answer for a live partner page. */
    readonly ownsPartner?: boolean;
}

/** What the business tab of an account is made of. */
export interface BusinessTabKind {
    /** True when the actor has a business group, a partner page or `ACCESS_PANEL_ADMIN`. */
    readonly hasBusiness: boolean;
    /** True when the actor has the editorial group. */
    readonly hasEditorial: boolean;
    /** i18n key of the tab word AND of the business page title («Mis negocios» / «Mi contenido»). */
    readonly labelKey: 'account.tabs.business' | 'account.tabs.content';
}

/**
 * Decides whether an account has the business tab and what it is called. The
 * tab bar and the `/mi-cuenta/negocios` page title both read this, so the two
 * can never disagree.
 *
 * @param input - See {@link BuildAccountTabsInput}.
 * @returns The facts behind the tab; `hasBusiness || hasEditorial` is «the tab exists».
 */
export function resolveBusinessTabKind({
    groups,
    permissions = [],
    ownsPartner = false
}: BuildAccountTabsInput): BusinessTabKind {
    const groupIds = new Set(groups.map((entry) => entry.group.id));
    const hasBusiness =
        ownsPartner ||
        permissions.includes(PermissionEnum.ACCESS_PANEL_ADMIN) ||
        [...groupIds].some((id) => BUSINESS_GROUP_IDS_FOR_TAB.has(id));
    return {
        hasBusiness,
        hasEditorial: groupIds.has(EDITORIAL_GROUP_ID),
        labelKey: hasBusiness ? 'account.tabs.business' : 'account.tabs.content'
    };
}

/**
 * Builds the tabs for an account: Inicio, the business tab when it applies,
 * Mis viajes and Mi perfil. A pure tourist gets three.
 *
 * @param input - See {@link BuildAccountTabsInput}.
 * @returns The tabs in display order.
 */
export function buildAccountTabs(input: BuildAccountTabsInput): readonly AccountTab[] {
    const { hasBusiness, hasEditorial, labelKey } = resolveBusinessTabKind(input);

    const tabs: AccountTab[] = [{ id: 'home', labelKey: 'account.tabs.home', path: 'mi-cuenta' }];
    if (hasBusiness || hasEditorial) {
        tabs.push({ id: 'business', labelKey, path: 'mi-cuenta/negocios' });
    }
    tabs.push(
        { id: 'trips', labelKey: 'account.tabs.trips', path: 'mi-cuenta/viajes' },
        { id: 'profile', labelKey: 'account.tabs.profile', path: 'mi-cuenta/perfil' }
    );
    return tabs;
}

/**
 * The tab each `activeSection` belongs to. EVERY section key an account page can
 * pass is listed, so a new section is a conscious choice:
 * `test/lib/account-nav-tabs.test.ts` fails when a key from the nav config, the
 * pages or the owner lists is missing here.
 */
export const ACCOUNT_TAB_FOR_SECTION: Readonly<Record<string, AccountTabId>> = {
    // Inicio.
    'mi-cuenta': 'home',

    // Mis negocios / Mi contenido.
    negocios: 'business',
    'host-dashboard': 'business',
    propiedades: 'business',
    'resenas-recibidas': 'business',
    'owner-messages': 'business',
    promociones: 'business',
    'directorio-proveedores': 'business',
    'usos-de-beneficio': 'business',
    'tablero-locales': 'business',
    'tablero-experiencias': 'business',
    // The owner list reached without (or with an unknown) `vertical` query.
    comercio: 'business',
    ...Object.fromEntries(
        OWNER_LIST_VERTICALS.flatMap((vertical) => [
            [ownerListSectionKey({ vertical }), 'business' as const],
            // HOS-3050: the account-wide received reviews of the vertical.
            [ownerReviewsSectionKey({ vertical }), 'business' as const]
        ])
    ),
    publicaciones: 'business',
    eventos: 'business',
    proveedor: 'business',
    partner: 'business',

    // Mis viajes.
    viajes: 'trips',
    favoritos: 'trips',
    'historial-busquedas': 'trips',
    alertas: 'trips',
    reservas: 'trips',
    'avisos-de-locales': 'trips',
    recomendaciones: 'trips',
    resenas: 'trips',
    messages: 'trips',

    // Mi perfil.
    perfil: 'profile',
    editar: 'profile',
    suscripcion: 'profile',
    complementos: 'profile',
    referidos: 'profile',
    preferencias: 'profile',
    cuentas: 'profile',
    newsletter: 'profile',
    novedades: 'profile',
    ayuda: 'profile',
    'asistentes-ia': 'profile',
    publica: 'profile',
    aliados: 'profile'
};

/** The section key of each tab's own page (the tab root). Deeper pages are not roots. */
export const ACCOUNT_TAB_ROOT_SECTION: Readonly<Record<AccountTabId, string>> = {
    home: 'mi-cuenta',
    business: 'negocios',
    trips: 'viajes',
    profile: 'perfil'
};

/**
 * Tells whether a page IS the root page of its tab, as opposed to a deeper page
 * of that section. The bar uses it to pick `aria-current="page"` (the root) or
 * `"location"` (somewhere inside the section).
 *
 * @param input - Options object.
 * @param input.activeSection - The page's `activeSection` prop.
 * @returns `true` when the page is the tab's own page.
 */
export function isActiveTabRoot({ activeSection }: { readonly activeSection: string }): boolean {
    const tab = resolveActiveTab({ activeSection });
    return ACCOUNT_TAB_ROOT_SECTION[tab] === activeSection;
}

/**
 * Resolves the tab that stays highlighted for a page.
 *
 * @param input - Options object.
 * @param input.activeSection - The page's `activeSection` prop.
 * @returns The tab id; an unmapped key reads as Inicio (the totality test keeps that from happening).
 */
export function resolveActiveTab({
    activeSection
}: {
    readonly activeSection: string;
}): AccountTabId {
    return ACCOUNT_TAB_FOR_SECTION[activeSection] ?? 'home';
}
