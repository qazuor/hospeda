/**
 * @file venue-group-birthday-pages.test.ts
 * @description Source contracts of the group and birthday pages (HOS-2277/2278): the
 * language-neutral `/grupo/[token]/` page (no cache, no session read), the birthday block
 * of the public venue page (only with the benefit, session-blind, no plan names, never
 * next to the events CTA) and the editor section that carries the benefit form.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EDITOR_SECTION_SLUGS } from '@repo/portal-routes';
import { describe, expect, it } from 'vitest';
import { LISTING_SECTION_PRESENTATION } from '@/lib/editor/listing-section-presentation';
import { isLanguageNeutralRoute } from '@/lib/middleware-helpers';
import { LANGUAGE_NEUTRAL_PREFIXES } from '@/lib/routes';

const SRC = resolve(import.meta.dirname, '../../src');
const read = (relative: string): string => readFileSync(resolve(SRC, relative), 'utf8');

describe('/grupo/[token]/ page', () => {
    const page = read('pages/[lang]/grupo/[token].astro');
    const shared = read('pages/grupo/[token].astro');

    it('keeps the shared link language-neutral, so the middleware never rewrites it', () => {
        expect(LANGUAGE_NEUTRAL_PREFIXES).toContain('/grupo/');
        expect(isLanguageNeutralRoute({ path: '/grupo/0123456789abcdef0123456789abcdef/' })).toBe(
            true
        );
        expect(isLanguageNeutralRoute({ path: '/algo/grupo/abc/' })).toBe(false);
        // The localized page is NOT neutral: it carries the locale prefix.
        expect(
            isLanguageNeutralRoute({ path: '/es/grupo/0123456789abcdef0123456789abcdef/' })
        ).toBe(false);
    });

    it('redirects the shared link to the localized page, negotiating the locale', () => {
        expect(shared).toContain('parseAcceptLanguage');
        expect(shared).toMatch(/new Response\(null, \{ status: 302, headers \}\)/);
        expect(shared).toContain('encodeURIComponent(token)');
        expect(shared).not.toMatch(/fetchGroupInvite/);
    });

    it('is SSR and never cached, with no-store on the document, in both routes', () => {
        for (const source of [page, shared]) {
            expect(source).toContain('export const prerender = false');
            expect(source).toMatch(/cacheable:\s*false/);
            expect(source).toContain("'Cache-Control', 'no-store'");
        }
    });

    it('does not read the session on the server', () => {
        for (const source of [page, shared]) {
            const frontmatter = source.slice(0, source.indexOf('---', 3));
            expect(frontmatter).not.toMatch(
                /Astro\.locals\.user|getSession|cookieHeader|headers\.get\('cookie'\)/
            );
        }
    });

    it('uses the standard site layout, not the minimal error one', () => {
        expect(page).toContain('DefaultLayout');
        expect(page).not.toContain('ErrorLayout');
    });

    it('answers the same 404 message for every invite that does not resolve, closed ones included', () => {
        expect(page).toContain('if (unavailable) Astro.response.status = 404;');
        expect(page).toContain("t('venue.group.page.unavailableTitle')");
        expect(page).toContain("path: 'comer-y-salir'");
        expect(page).toContain("t('venue.group.page.loadError')");
        // A closed link must stay indistinguishable from a nonexistent one (HOS-2277).
        expect(page).not.toContain('410');
        expect(page).not.toContain('venue.group.page.closed');
        expect(page).not.toContain('StatusPage');
    });

    it('is noindex and hydrates the join island with the token', () => {
        expect(page).toContain('noindex={true}');
        expect(page).toMatch(/<GroupJoin client:load/);
    });
});

describe('public venue page: birthday block', () => {
    const page = read('pages/[lang]/comer-y-salir/[slug].astro');
    const block = read('components/venue/VenueBirthdayBlock.astro');

    it('mounts the block only when the payload carries the benefit', () => {
        expect(page).toMatch(/\{birthdayBenefit && \(\s*<VenueBirthdayBlock/);
        expect(page).toContain('venue.birthdayBenefit ?? null');
    });

    it('stays session-blind and names no plan', () => {
        for (const source of [block, page.slice(page.indexOf('const groupEnabled'))]) {
            expect(source.slice(0, 2500)).not.toMatch(/Astro\.locals\.user|getSession/);
        }
        // The rendered markup (after the frontmatter) names no plan.
        expect(block.slice(block.indexOf('---', 3))).not.toMatch(/plan/i);
    });

    it('is not the events CTA and is not mounted beside it', () => {
        expect(block).not.toContain('VenueEventsCta');
        const birthdayAt = page.indexOf('<VenueBirthdayBlock');
        const eventsAt = page.indexOf('Component: VenueEventsCta');
        expect(birthdayAt).toBeGreaterThan(-1);
        // The events CTA is built in the offers slot map, far from the birthday sign.
        expect(Math.abs(birthdayAt - eventsAt)).toBeGreaterThan(2000);
    });

    it('links its button to the wrapper the booking island lives in', () => {
        expect(block).toContain('href={BIRTHDAY_BOOKING_HASH}');
        expect(page).toContain('<div id="reservar-cumple" slot="lead">');
    });

    it('offers groups to the island only when reservations are on too', () => {
        expect(page).toContain(
            'const groupEnabled = showReservations && venue.groupReservationsEnabled === true'
        );
    });
});

describe('birthday section of the venue editor', () => {
    const page = read('pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/cumpleanos.astro');

    it('resolves the section by its slug and reads the locked state from the resolver', () => {
        expect(page).toContain("sectionSlug: 'cumpleanos'");
        expect(page).toContain('sectionStates');
        expect(page).toContain('currentSectionSlug="cumpleanos"');
        expect(page).toContain('export const prerender = false');
    });

    it('is released: the registry offers it and the portal map names its slug', () => {
        const presentation = LISTING_SECTION_PRESENTATION.venue.birthday;
        expect(presentation.slug).toBe('cumpleanos');
        expect(EDITOR_SECTION_SLUGS.venue.birthday).toBe('cumpleanos');
    });

    it('feeds the allowsGroups switch of the capacity page from the same section', () => {
        const reservas = read(
            'pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/reservas.astro'
        );
        expect(reservas).toContain("sectionStates.birthday?.state === 'available'");
        expect(reservas).toContain('groupsUpsellPlanName={upsellPlans.birthday}');
    });
});

describe('Mi cuenta -> Reservas page', () => {
    it('adds the groups the user joined as a section', () => {
        const page = read('pages/[lang]/mi-cuenta/reservas/index.astro');
        expect(page).toContain('<MyGroupMemberships client:load');
    });
});
