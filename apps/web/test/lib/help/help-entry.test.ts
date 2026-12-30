/**
 * HOS-2410 web-ui §6 (AC-21, AC-22) — the «?» lookup.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HELP_INDEX } from '@repo/help';
import { describe, expect, it } from 'vitest';
import {
    findHelpEntry,
    HELP_CENTER_FALLBACK_PAGES,
    HELP_ENTRY_ARTICLE_IDS,
    helpCenterLinkAttributes,
    helpLinkAttributes,
    helpLinkOpensNewTab,
    pageHelpAnchor,
    sectionHelpAnchor
} from '../../../src/lib/help/help-entry';
import { createTranslations } from '../../../src/lib/i18n';

describe('pageHelpAnchor', () => {
    it('turns a /mi-cuenta route pattern into a page anchor', () => {
        expect(pageHelpAnchor({ routePattern: '/[lang]/mi-cuenta' })).toBe('page:mi-cuenta');
        expect(pageHelpAnchor({ routePattern: '/[lang]/mi-cuenta/propiedades/[id]/editar' })).toBe(
            'page:mi-cuenta/propiedades/[id]/editar'
        );
    });

    it('gives no anchor outside /mi-cuenta, so no «?» renders there (AC-21)', () => {
        expect(pageHelpAnchor({ routePattern: '/[lang]/publicar' })).toBeUndefined();
        expect(pageHelpAnchor({ routePattern: '/[lang]/mi-cuentas' })).toBeUndefined();
        expect(pageHelpAnchor({ routePattern: '/' })).toBeUndefined();
    });
});

describe('findHelpEntry', () => {
    it('finds the article whose entryFor claims a section (AC-21)', () => {
        // Arrange
        const anchor = sectionHelpAnchor({ vertical: 'accommodation', slug: 'fotos' });
        const owner = HELP_INDEX.locales.es.find((article) => article.entryFor.includes(anchor));

        // Act
        const entry = findHelpEntry({ anchor, locale: 'es' });

        // Assert
        expect(owner).toBeDefined();
        expect(entry).toEqual({ id: owner?.id, title: owner?.title });
    });

    it('finds nothing for an anchor no article claims, so the fallback decides (AC-22)', () => {
        expect(findHelpEntry({ anchor: 'page:mi-cuenta/favoritos', locale: 'es' })).toBeUndefined();
        expect(findHelpEntry({ anchor: undefined, locale: 'es' })).toBeUndefined();
    });

    it('maps every entryFor of the index to its article', () => {
        const claimed = HELP_INDEX.locales.es.flatMap((article) => article.entryFor);
        expect(HELP_ENTRY_ARTICLE_IDS.size).toBe(claimed.length);
    });
});

describe('helpLinkOpensNewTab (HOS-2552)', () => {
    it('stays in the same tab on the help landing and on an article', () => {
        expect(helpLinkOpensNewTab({ anchor: 'page:mi-cuenta/ayuda' })).toBe(false);
        expect(helpLinkOpensNewTab({ anchor: 'page:mi-cuenta/ayuda/[id]' })).toBe(false);
    });

    it('opens a new tab from every other page and editor section (AC-21 of HOS-2410)', () => {
        expect(helpLinkOpensNewTab({ anchor: 'page:mi-cuenta/suscripcion' })).toBe(true);
        expect(helpLinkOpensNewTab({ anchor: 'page:mi-cuenta/ayudante' })).toBe(true);
        expect(helpLinkOpensNewTab({ anchor: 'section:accommodation.fotos' })).toBe(true);
    });
});

describe('helpLinkAttributes (what HelpLink.astro renders, HOS-2552)', () => {
    const entry = { id: 'help-center', title: 'Cómo usar la ayuda' };
    const { t } = createTranslations('es');

    it('inside help: same tab, no rel, no «new tab» in the accessible name', () => {
        // Act
        const link = helpLinkAttributes({
            anchor: 'page:mi-cuenta/ayuda/[id]',
            entry,
            locale: 'es',
            t
        });

        // Assert
        expect(link).toEqual({
            href: '/es/mi-cuenta/ayuda/help-center/',
            target: undefined,
            rel: undefined,
            ariaLabel: 'Ayuda: Cómo usar la ayuda'
        });
    });

    it('elsewhere: new tab with noopener, and the accessible name says so', () => {
        // Act
        const link = helpLinkAttributes({
            anchor: 'page:mi-cuenta/suscripcion',
            entry,
            locale: 'es',
            t
        });

        // Assert
        expect(link).toEqual({
            href: '/es/mi-cuenta/ayuda/help-center/',
            target: '_blank',
            rel: 'noopener',
            ariaLabel: 'Ayuda: Cómo usar la ayuda (se abre en una pestaña nueva)'
        });
    });
});

describe('helpCenterLinkAttributes (a screen with no article yet)', () => {
    const { t } = createTranslations('es');

    it.each([
        ['accommodation', 'host'],
        ['venue', 'venue'],
        ['experience', 'experience']
    ])('a %s section opens the help center on the %s tab', (vertical, audience) => {
        const link = helpCenterLinkAttributes({
            anchor: sectionHelpAnchor({ vertical, slug: 'seccion-sin-articulo' }),
            locale: 'es',
            t
        });

        expect(link).toEqual({
            href: `/es/mi-cuenta/ayuda/?para=${audience}`,
            target: '_blank',
            rel: 'noopener',
            ariaLabel: 'Ayuda: Centro de ayuda (se abre en una pestaña nueva)'
        });
    });

    it('a publisher page opens the help center with no tab', () => {
        const link = helpCenterLinkAttributes({
            anchor: 'page:mi-cuenta/preferencias',
            locale: 'en',
            t: createTranslations('en').t
        });

        expect(link?.href).toBe('/en/mi-cuenta/ayuda/');
        expect(link?.ariaLabel).toBe('Help: Help center (opens in a new tab)');
    });

    it('gives nothing on a tourist page, a staff page or without an anchor', () => {
        for (const anchor of [
            'page:mi-cuenta/alertas',
            'page:mi-cuenta/cuentas',
            undefined,
            null
        ]) {
            expect(helpCenterLinkAttributes({ anchor, locale: 'es', t })).toBeUndefined();
        }
    });

    it('covers exactly the pages whose article is pending, plus the per-listing ones', () => {
        // Arrange
        const exemptions = JSON.parse(
            readFileSync(
                resolve(__dirname, '../../../../../packages/help/coverage-exemptions.json'),
                'utf8'
            )
        ) as readonly { readonly anchor: string; readonly kind: string }[];
        const pending = exemptions
            .filter(({ anchor, kind }) => kind === 'pending-content' && anchor.startsWith('page:'))
            .map(({ anchor }) => anchor);

        const perListing = [
            'page:mi-cuenta/comercio/[vertical]/[id]/badge',
            'page:mi-cuenta/comercio/[vertical]/[id]/resenas',
            'page:mi-cuenta/comercio/[vertical]/[id]/reservas',
            'page:mi-cuenta/comercio/[vertical]/resenas',
            'page:mi-cuenta/propiedades/[id]/badge'
        ];

        // Assert: writing an article (and dropping its exemption) drops the page too.
        expect([...HELP_CENTER_FALLBACK_PAGES].sort()).toEqual([...pending, ...perListing].sort());
    });
});

describe('help i18n keys built at runtime resolve in every locale (HOS-2552)', () => {
    // The web `t` takes `fullKey: string`, so typecheck cannot catch a typo
    // in a template-literal key; this test does.
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('%s resolves editorSectionLabel.* and ariaLabelSameTab', (locale) => {
        const { t } = createTranslations(locale);
        for (const vertical of ['accommodation', 'venue', 'experience'] as const) {
            const text = t(`account.help.article.editorSectionLabel.${vertical}`, undefined, {
                label: 'X'
            });
            expect(text).toMatch(/^X /);
            expect(text).not.toContain('account.help');
        }
        expect(t('account.help.link.ariaLabelSameTab', undefined, { title: 'T' })).toMatch(/: T$/);
    });
});
