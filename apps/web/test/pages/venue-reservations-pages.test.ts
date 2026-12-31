/**
 * @file venue-reservations-pages.test.ts
 * @description Source contracts of the venue reservation pages (HOS-2275): the public
 * venue page stays session-blind and mounts the booking island lazily, the three new
 * account pages carry their gates, and the nav, the editor registry and the portal
 * route map know the new pages.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EDITOR_SECTION_SLUGS, UNRELEASED_EDITOR_SECTIONS } from '@repo/portal-routes';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_NAV_GROUPS } from '@/config/navigation';
import { ACCOUNT_TAB_FOR_SECTION } from '@/lib/account-nav-tabs';
import { LISTING_SECTION_PRESENTATION } from '@/lib/editor/listing-section-presentation';

const SRC = resolve(import.meta.dirname, '../../src');
const read = (relative: string): string => readFileSync(resolve(SRC, relative), 'utf8');

describe('public venue page (comer-y-salir/[slug].astro)', () => {
    const page = read('pages/[lang]/comer-y-salir/[slug].astro');

    it('mounts the booking island lazily and only from the public flag', () => {
        expect(page).toContain('<VenueReservationButton');
        expect(page).toMatch(/<VenueReservationButton[\s\S]*?client:visible/);
        expect(page).toContain('venue.reservationsEnabled === true');
    });

    it('does not read the session to decide anything about reservations', () => {
        const block = page.slice(page.indexOf('const reservationKinds'));
        expect(block.slice(0, 600)).not.toMatch(/Astro\.locals\.user|getSession/);
    });
});

describe('Mi cuenta -> Mis reservas page', () => {
    const page = read('pages/[lang]/mi-cuenta/reservas/index.astro');

    it('is SSR, signed-in only and reads with the visitor cookie', () => {
        expect(page).toContain('export const prerender = false');
        expect(page).toContain('Astro.locals.user');
        expect(page).toContain("cookieHeader: Astro.request.headers.get('cookie')");
    });

    it('says a failed read as a failure, not as an empty list', () => {
        expect(page).toContain('loadFailed');
    });

    it('is a section of the trips tab and has a nav entry', () => {
        expect(ACCOUNT_TAB_FOR_SECTION.reservas).toBe('trips');
        const tourist = ACCOUNT_NAV_GROUPS.find((group) => group.id === 'turista');
        const entry = tourist?.items.find((item) => item.id === 'reservations');
        expect(entry?.href).toBe('mi-cuenta/reservas');
        expect(entry?.i18nKey).toBe('account.nav.reservations');
    });
});

describe('venue owner panel page', () => {
    const page = read('pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/reservas.astro');

    it('gates the area and resolves the owner like the QR and reviews pages', () => {
        expect(page).toContain('guardVenueOrExperienceArea');
        expect(page).toContain('resolveComercioQrPage');
        // HOS-1040: the same page serves the departure reservations of an experience.
        expect(page).toContain('ExperienceReservationsPanel');
        expect(page).toContain('export const prerender = false');
    });

    it('is NOT gated by the plan, so existing reservations stay actionable after a downgrade', () => {
        expect(page).not.toMatch(/sectionStates|entitlement/i);
    });
});

describe('capacity section of the venue editor', () => {
    const page = read('pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/reservas.astro');

    it('resolves the section by its slug and reads the locked state from the resolver', () => {
        expect(page).toContain("sectionSlug: 'reservas'");
        expect(page).toContain('sectionStates');
        expect(page).toContain('currentSectionSlug="reservas"');
    });

    it('is released: the registry offers it and the portal map names its slug', () => {
        const presentation = LISTING_SECTION_PRESENTATION.venue.reservations;
        expect(presentation.slug).toBe('reservas');
        expect('unreleased' in presentation && presentation.unreleased).toBeFalsy();
        expect(EDITOR_SECTION_SLUGS.venue.reservations).toBe('reservas');
        // HOS-2274's guestList is the only venue section without an editor page of its own.
        expect(UNRELEASED_EDITOR_SECTIONS.venue).toEqual(['guestList']);
    });
});

describe('Mi cuenta -> Avisos de locales page (HOS-2266)', () => {
    const page = read('pages/[lang]/mi-cuenta/avisos-de-locales/index.astro');

    it('is SSR, signed-in only and hands the list to its island', () => {
        expect(page).toContain('export const prerender = false');
        expect(page).toContain('Astro.locals.user');
        expect(page).toMatch(/<MyVenueNotifications client:load/);
        expect(page).toContain('activeSection="avisos-de-locales"');
    });

    it('is a section of the trips tab and has a nav entry', () => {
        expect(ACCOUNT_TAB_FOR_SECTION['avisos-de-locales']).toBe('trips');
        const tourist = ACCOUNT_NAV_GROUPS.find((group) => group.id === 'turista');
        const entry = tourist?.items.find((item) => item.id === 'venueNotifications');
        expect(entry?.href).toBe('mi-cuenta/avisos-de-locales');
        expect(entry?.i18nKey).toBe('account.nav.venueNotifications');
    });
});

describe('venue editor events page (HOS-2266)', () => {
    it('mounts the owner followers card', () => {
        const page = read('pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/eventos.astro');
        expect(page).toMatch(/<VenueFollowersCard client:load listingId=\{listingId\}/);
    });
});
