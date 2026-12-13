/**
 * @file Header.test.ts
 * @description Source-based unit tests for the redesigned Header.astro (REQ-096-16).
 *
 * Astro components cannot be rendered in Vitest / jsdom so we assert on
 * the source text to verify structure, semantics, and the REQ-096-16
 * requirements: nav items, Publicar CTA visibility, UserMenu island wiring,
 * and the mobile «Menú» (HOS-2756, which replaced the hamburger and the avatar sheet).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(resolve(__dirname, '../../src/layouts/Header.astro'), 'utf8');

describe('TEST:B13a:25 header', () => {
    const islandSources = [
        ['Header.astro', '../../src/layouts/Header.astro'],
        ['UserMenu.client.tsx', '../../src/components/shared/navigation/UserMenu.client.tsx'],
        ['MainMenu.client.tsx', '../../src/components/shared/navigation/MainMenu.client.tsx'],
        ['PublishMenu.client.tsx', '../../src/components/shared/navigation/PublishMenu.client.tsx']
    ] as const;

    it('keeps capabilities and the retired endpoint out of the header and its islands', () => {
        for (const [name, path] of islandSources) {
            const source = readFileSync(resolve(__dirname, path), 'utf8');
            expect(source, name).not.toMatch(
                /useMyEntitlements|getEntitlementsCached|effectiveSetApi/
            );
            expect(source, name).not.toContain('/protected/users/me/entitlements');
        }
    });

    it('keeps the Publicar CTA unconditional (HOS-691 AC-12)', () => {
        expect(src).toContain('<PublishMenu');
        expect(src).not.toMatch(/const\s+isAlreadyHost/);
        expect(src).not.toContain('EntitlementKey.PUBLISH_ACCOMMODATIONS');
    });
});

// ─── File structure ───────────────────────────────────────────────────────────

describe('Header.astro — file structure', () => {
    it('has a JSDoc file header', () => {
        expect(src).toContain('@file Header.astro');
    });

    it('defines a Props interface with locale', () => {
        expect(src).toContain('interface Props');
        expect(src).toContain('readonly locale: SupportedLocale');
    });

    it('imports UserMenu from the shared navigation directory', () => {
        expect(src).toContain('shared/navigation/UserMenu.client');
    });

    it('imports buildUrl from @/lib/urls', () => {
        expect(src).toContain('from "@/lib/urls"');
    });
});

// ─── Navigation ───────────────────────────────────────────────────────────────

describe('Header.astro — navigation', () => {
    // HOS-2963: the links live in one model shared by the desktop bar and the
    // mobile «Menú»; Header.astro only consumes it.
    const links = readFileSync(
        resolve(__dirname, '../../src/lib/navigation/header-nav-links.ts'),
        'utf8'
    );

    it('reads its links from the shared header nav model', () => {
        expect(src).toContain('buildHeaderNavLinks({ locale, t })');
        expect(src).not.toContain('t("nav.contact")');
    });

    it('adds the catalog collections to the venue item and renders the desktop submenu', () => {
        expect(links).toContain('children: buildVenueCollectionNavItems({ locale, t })');
        expect(src).toContain('<HeaderNavSubmenu');
    });

    it('defines the expected nav links', () => {
        for (const key of [
            'nav.accommodations',
            'nav.destinations',
            'nav.events',
            'nav.blog',
            'nav.contact'
        ]) {
            expect(links).toContain(`t('${key}')`);
        }
    });

    it('builds URLs with buildUrl for all nav links', () => {
        for (const path of [
            '/alojamientos/',
            '/destinos/',
            '/eventos/',
            '/publicaciones/',
            '/contacto/'
        ]) {
            expect(links).toContain(`buildUrl({ locale, path: '${path}' })`);
        }
    });

    it('renders a <nav> element with aria-label', () => {
        expect(src).toContain('<nav');
        expect(src).toContain('nav.mainNavigation');
    });

    it('marks the active link with aria-current="page"', () => {
        expect(src).toContain("aria-current={isActive ? 'page' : undefined}");
    });

    it('hides desktop nav below 1025px via CSS', () => {
        expect(src).toContain('min-width: 1025px');
        expect(src).toContain('.header__nav');
    });
});

// ─── "Publicar" CTA (HOS-691: three-way dropdown) ──────────────────────────────

describe('Header.astro — Publicar CTA', () => {
    it('mounts the PublishMenu island (three-way dropdown, HOS-691)', () => {
        expect(src).toContain(
            'import { PublishMenu } from "@/components/shared/navigation/PublishMenu.client";'
        );
        expect(src).toContain('<PublishMenu');
    });

    it('does not build a single /publicar/ CTA link inline anymore', () => {
        // HOS-691: the header used to render a static GradientButton pointing
        // at /publicar/ directly. The three destinations now live in
        // PublishMenu.client.tsx (sourced from PUBLISH_CTA_OPTIONS), not here.
        // Checks the actual import/tag usage rather than the bare word
        // "GradientButton", which this test file's own JSDoc-style comments
        // (and Header.astro's own explanatory comments) may legitimately
        // mention for historical context.
        expect(src).not.toContain('buildUrl({ locale, path: "/publicar/" })');
        expect(src).not.toContain("from '@/components/shared/ui/GradientButton.astro'");
        expect(src).not.toContain('<GradientButton');
    });

    it('does NOT gate the CTA behind an isAlreadyHost / entitlements check (AC-12)', () => {
        // The old header hid the CTA entirely for an existing HOST via an SSR
        // entitlements fetch. HOS-691 AC-12 requires the control to be
        // present for a HOST (and a VENUE_OWNER) account, so that check —
        // and the SSR fetch backing it — must be gone. Checks the actual
        // declaration/fetch-call shape rather than a bare substring, which
        // this file's own explanatory comments may legitimately mention.
        expect(src).not.toMatch(/const\s+isAlreadyHost/);
        expect(src).not.toContain('EntitlementKey.PUBLISH_ACCOMMODATIONS');
        expect(src).not.toContain('from "@repo/billing"');
    });

    it('renders PublishMenu with client:idle, locale, and the header__cta class', () => {
        const islandTag = src.slice(
            src.indexOf('<PublishMenu'),
            src.indexOf('/>', src.indexOf('<PublishMenu')) + 2
        );
        expect(islandTag).toContain('client:idle');
        expect(islandTag).toContain('locale={locale}');
        expect(islandTag).toContain('className="header__cta"');
    });

    it('does NOT hide the CTA under 1200px (REQ-096-16: Publicar visible at all widths)', () => {
        // The old header hid .header__cta under 1200px. REQ-096-16 requires
        // it to stay visible everywhere, so search the relevant CSS slice
        // for any rule that would set display:none on this exact class.
        const ctaBlock = src.slice(src.indexOf('.header__cta'));
        const ctaCssEnd = ctaBlock.indexOf('/* ──');
        const ctaCss = ctaCssEnd === -1 ? ctaBlock : ctaBlock.slice(0, ctaCssEnd);
        expect(ctaCss).not.toMatch(/\.header__cta[^{]*\{[^}]*display:\s*none/);
    });

    it('renders the CTA outside the «Menú»-only area (within header__right)', () => {
        // CTA and the «Menú» slot must both be inside .header__right
        const rightBlock = src.slice(src.indexOf('header__right'));
        expect(rightBlock).toContain('header__cta');
        expect(rightBlock).toContain('header__main-menu');
    });
});

// ─── Search icon ─────────────────────────────────────────────────────────────

describe('Header.astro — search icon', () => {
    // Commit c4b9da5cc (chore: remove non-functional search icon from header) intentionally
    // removed the SearchIcon, its /busqueda/ link, and the nav.search i18n key because the
    // route was not yet functional. These tests now assert the element is absent.
    it('does not render a search icon link (removed as non-functional)', () => {
        expect(src).not.toContain('SearchIcon');
    });

    it('does not link to /busqueda/ from the header (search icon removed)', () => {
        expect(src).not.toContain('buildUrl({ locale, path: "busqueda" })');
    });
});

// ─── UserMenu island ──────────────────────────────────────────────────────────

describe('Header.astro — UserMenu island', () => {
    it('uses client:load directive for UserMenu', () => {
        expect(src).toContain('client:load');
    });

    it('passes initialUser prop to UserMenu', () => {
        expect(src).toContain('initialUser={initialUserMenuUser}');
    });

    it('passes locale prop to UserMenu', () => {
        expect(src).toContain('locale={locale}');
    });

    it('reads Astro.locals.user for auth state', () => {
        expect(src).toContain('Astro.locals.user');
    });

    it('builds initialUserMenuUser from server session data', () => {
        expect(src).toContain('initialUserMenuUser');
    });

    it('sets initialUserMenuUser to null when no session', () => {
        expect(src).toContain('initialUserMenuUser = serverUser\n    ?');
    });
});

// ─── Mobile «Menú» ────────────────────────────────────────────────────────────

describe('Header.astro — mobile «Menú» (HOS-2756)', () => {
    const islandTag = src.slice(
        src.indexOf('<MainMenu'),
        src.indexOf('/>', src.indexOf('<MainMenu')) + 2
    );

    it('mounts exactly one MainMenu island and probes no MCP flag', () => {
        expect(src.match(/<MainMenu\b/g)).toHaveLength(1);
        expect(src).not.toContain('getConfiguredMcpUrl');
    });

    it('leaves no avatar sheet, hamburger or old menu island behind (AC-8)', () => {
        expect(src).not.toContain('AccountSheet');
        expect(src).not.toContain('HamburgerIcon');
        expect(src).not.toContain('mobile-toggle');
        expect(src).not.toContain('MobileMenuIsland');
    });

    it('hides the «Menú» slot from 1025px, where UserMenu takes over (AC-13)', () => {
        expect(src).toMatch(
            /@media \(min-width: 1025px\) \{\s*\.header__main-menu \{\s*display: none;/
        );
    });

    it('hydrates with client:load, never server:defer (fixed the get-session flood)', () => {
        // server:defer islands are a SEPARATE browser→server request, which once
        // flooded the API's `auth` rate-limit bucket on every page view.
        expect(islandTag).toContain('client:load');
        expect(islandTag).not.toContain('server:defer');
    });

    it('passes the SSR auth hint (initialUser/initialRoles) and the site sections', () => {
        expect(islandTag).toContain('initialUser={initialUserMenuUser}');
        expect(islandTag).toContain('initialRoles={serverUserRoles}');
        expect(islandTag).toContain('navItems={mobileNavItems}');
    });
});

// ─── Accessibility ────────────────────────────────────────────────────────────

describe('Header.astro — accessibility', () => {
    it('header element has role="banner"', () => {
        expect(src).toContain('role="banner"');
    });

    it('logo link has aria-label', () => {
        expect(src).toContain('nav.goHome');
    });

    it('search icon is absent (removed by c4b9da5cc — nav.search key no longer in header)', () => {
        // The search icon and its nav.search ariaLabel were removed alongside the element.
        expect(src).not.toContain('nav.search');
    });
});

// ─── Hero/scroll behavior ─────────────────────────────────────────────────────

describe('Header.astro — hero and scroll behavior', () => {
    it('applies header--hero class for homepage', () => {
        expect(src).toContain('header--hero');
        expect(src).toContain('isHero');
    });

    it('has a scroll handler script for navbar--scrolled class', () => {
        expect(src).toContain('navbar--scrolled');
        expect(src).toContain('initHeaderScroll');
    });

    it('uses astro:page-load event for View Transitions compatibility', () => {
        expect(src).toContain('astro:page-load');
    });
});

// ─── Styling ─────────────────────────────────────────────────────────────────

describe('Header.astro — styling', () => {
    it('uses CSS custom properties for colors (no hardcoded colors)', () => {
        // SPEC-176 commit cd468c2cb replaced bare var(--core-card) with alpha-variant tokens
        // e.g. var(--core-card-a85) / var(--core-card-a95). Test matches the alpha token prefix.
        expect(src).toContain('var(--core-card-a');
        expect(src).toContain('var(--brand-primary)');
    });

    it('delegates the sans brand to the shared static wordmark', () => {
        expect(src).toContain('<BrandWordmark logoSrc={mobileLogoSrc} size="lg" />');
        expect(src).not.toContain('var(--font-decorative)');
    });

    it('uses var(--font-sans) for nav links', () => {
        expect(src).toContain('var(--font-sans)');
    });

    it('uses var(--radius-pill) for CTA button', () => {
        expect(src).toContain('var(--radius-pill)');
    });

    it('uses position: sticky for the header', () => {
        expect(src).toContain('position: sticky');
    });
});
