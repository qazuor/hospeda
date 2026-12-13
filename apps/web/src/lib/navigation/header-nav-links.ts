/**
 * @file header-nav-links.ts
 * @description Single source of truth for the site navigation links shown in the
 * public header, split by surface (HOS-2963).
 *
 * Desktop (>=1025px) and the mobile «Menú» (<1025px) do not show the same set:
 * «Contacto» left the desktop bar (the footer still links to /contacto/), but
 * the mobile menu keeps it so mobile is unchanged.
 */

import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { buildVenueCollectionNavItems } from '@/lib/venue/business-line-collection';

/** A navigation item, optionally with a flat list of sub-items. */
export interface HeaderNavLink {
    readonly label: string;
    readonly href: string;
    readonly children?: readonly { readonly label: string; readonly href: string }[];
}

/** Input of {@link buildHeaderNavLinks}. */
export interface BuildHeaderNavLinksInput {
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}

/** Output of {@link buildHeaderNavLinks}. */
export interface HeaderNavLinks {
    /** Links of the desktop bar. Never contains «Contacto». */
    readonly desktop: readonly HeaderNavLink[];
    /** Links of the mobile «Menú». Same as desktop plus «Contacto». */
    readonly mobile: readonly HeaderNavLink[];
}

/**
 * Builds the localized header navigation for both surfaces.
 *
 * @param input - Locale and translation function.
 * @returns The desktop and mobile link lists.
 */
export function buildHeaderNavLinks({ locale, t }: BuildHeaderNavLinksInput): HeaderNavLinks {
    const desktop: readonly HeaderNavLink[] = [
        { label: t('nav.accommodations'), href: buildUrl({ locale, path: '/alojamientos/' }) },
        { label: t('nav.destinations'), href: buildUrl({ locale, path: '/destinos/' }) },
        { label: t('nav.events'), href: buildUrl({ locale, path: '/eventos/' }) },
        {
            label: t('nav.venue'),
            href: buildUrl({ locale, path: '/comer-y-salir/' }),
            children: buildVenueCollectionNavItems({ locale, t })
        },
        { label: t('nav.experiences'), href: buildUrl({ locale, path: '/experiencias/' }) },
        { label: t('nav.blog'), href: buildUrl({ locale, path: '/publicaciones/' }) }
    ];
    const mobile: readonly HeaderNavLink[] = [
        ...desktop,
        { label: t('nav.contact'), href: buildUrl({ locale, path: '/contacto/' }) }
    ];
    return { desktop, mobile };
}
