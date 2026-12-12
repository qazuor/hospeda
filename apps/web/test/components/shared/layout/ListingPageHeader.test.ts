/** @module test/components/shared/layout/ListingPageHeader */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(__dirname, '../../../../src/components/shared/layout/ListingPageHeader.astro'),
    'utf8'
);

const ruleFor = (className: string): string => {
    const match = source.match(new RegExp(`\\.${className}\\s*\\{([^}]+)\\}`));
    expect(match, `missing CSS rule for ${className}`).not.toBeNull();
    return match?.[1] ?? '';
};

describe('TEST:1768:10 ListingPageHeader mobile tagline', () => {
    it.each([
        'listing-page-header__tagline',
        'listing-page-header__subtitle'
    ])('%s allows four complete lines and keeps compact collapse timing', (className) => {
        const rule = ruleFor(className);
        expect(rule).toMatch(/line-height:\s*1\.6\s*;/);
        expect(rule).toMatch(/max-height:\s*6\.4em\s*;/);
        expect(rule).toMatch(/overflow:\s*hidden\s*;/);
        expect(rule).toMatch(/max-height\s+var\(--wave-header-anim-duration,\s*0\.3s\)/);
    });
});

describe('ListingPageHeader compact title (HOS-2987)', () => {
    it('sizes the compact title 22-24px on one ellipsised line, outranking wh-compact-title', () => {
        expect(source).toMatch(
            /:global\(\.wave-header\.wave-header--compact\) \.listing-page-header \.listing-page-header__title\s*\{[^}]*font-size:\s*clamp\(1\.375rem, 2\.2vw, 1\.5rem\);[^}]*white-space:\s*nowrap;[^}]*text-overflow:\s*ellipsis;/
        );
    });

    it('keeps the tagline a direct 4px above the title (no extra air)', () => {
        expect(ruleFor('listing-page-header__tagline')).toMatch(/margin:\s*0 0 var\(--space-1\)/);
    });
});

describe('ListingPageHeader compact vertical centring (HOS-2987)', () => {
    it('pads the compact band symmetrically so the title sits on its centre', () => {
        expect(source).toMatch(
            /:global\(\.wave-header\.wave-header--compact \.wave-header__content:has\(\.listing-page-header\)\)\s*\{\s*padding-top:\s*1\.375rem;\s*padding-bottom:\s*1\.375rem;/
        );
    });

    it('drops the margins of the collapsed tagline and subtitle', () => {
        expect(source).toMatch(
            /:global\(\.wave-header--compact\) \.listing-page-header__tagline\s*\{\s*margin-bottom:\s*0;/
        );
        expect(source).toMatch(
            /:global\(\.wave-header--compact\) \.listing-page-header__subtitle\s*\{\s*margin-top:\s*0;/
        );
    });
});
