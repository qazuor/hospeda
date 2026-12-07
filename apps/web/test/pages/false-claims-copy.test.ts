/**
 * @file false-claims-copy.test.ts
 * @description HOS-2647: public copy no longer states things the product does
 * not do or that are not true (founding year, phone support, verified
 * reviews/accommodations, bookings, "leading platform", fixed monthly price).
 *
 * Reads the es/en/pt catalogs directly, so the check covers every locale and
 * does not depend on Astro rendering.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = ['es', 'en', 'pt'] as const;
type Locale = (typeof LOCALES)[number];

const LOCALE_DIR = resolve(__dirname, '../../../../packages/i18n/src/locales');

const catalog = (locale: Locale, file: string) =>
    JSON.parse(readFileSync(resolve(LOCALE_DIR, locale, `${file}.json`), 'utf8')) as unknown;

/** Every string leaf of a JSON subtree, with its dotted path. */
function leaves({ node, path }: { node: unknown; path: string }): Array<[string, string]> {
    if (typeof node === 'string') return [[path, node]];
    if (node && typeof node === 'object') {
        return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
            leaves({ node: value, path: path ? `${path}.${key}` : key })
        );
    }
    return [];
}

/** Subtree of a namespace file at a dotted path (empty path = whole file). */
function subtree({ locale, file, path }: { locale: Locale; file: string; path?: string }): unknown {
    return (path ? path.split('.') : []).reduce<unknown>(
        (node, segment) =>
            node && typeof node === 'object'
                ? (node as Record<string, unknown>)[segment]
                : undefined,
        catalog(locale, file)
    );
}

const strings = ({ locale, file, path }: { locale: Locale; file: string; path?: string }) =>
    leaves({ node: subtree({ locale, file, path }), path: path ?? '' }).map(([, value]) => value);

const exists = ({ locale, file, path }: { locale: Locale; file: string; path: string }) =>
    subtree({ locale, file, path }) !== undefined;

describe('false claims removed from public copy (HOS-2647)', () => {
    describe.each(LOCALES)('%s', (locale) => {
        it('does not claim a 2020 or 2022 founding year in about/home', () => {
            // Arrange
            const copy = [
                ...strings({ locale, file: 'about' }),
                ...strings({ locale, file: 'home', path: 'about' })
            ];

            // Act
            const offenders = copy.filter((value) => /2020|2022/.test(value));

            // Assert
            expect(offenders).toEqual([]);
        });

        it('does not call anything verified in home.statistics or benefits.tourist', () => {
            // Arrange
            const copy = [
                ...strings({ locale, file: 'home', path: 'statistics' }),
                ...strings({ locale, file: 'benefits', path: 'tourist' })
            ];

            // Act
            const offenders = copy.filter((value) => /verificad|verified/i.test(value));

            // Assert
            expect(offenders).toEqual([]);
        });

        it('does not promise phone support in the benefits namespace', () => {
            // Arrange
            const copy = strings({ locale, file: 'benefits' });

            // Act
            const offenders = copy.filter((value) =>
                /WhatsApp, (mail|e-mail|email)|tel[eé]fon|\bphone\b|office hours|hor[aá]rio comercial/i.test(
                    value
                )
            );

            // Assert
            expect(offenders).toEqual([]);
        });

        it('does not talk about bookings on the sign-in and sign-up pages', () => {
            // Arrange
            const copy = [
                ...strings({ locale, file: 'auth-ui', path: 'pages.signin.description' }),
                ...strings({ locale, file: 'auth-ui', path: 'pages.signup.description' })
            ];

            // Act
            const offenders = copy.filter((value) => /reserv|booking/i.test(value));

            // Assert
            expect(offenders).toEqual([]);
        });

        it('does not call Hospeda a leading platform', () => {
            // Arrange
            const copy = [
                ...strings({ locale, file: 'alliance-leads' }),
                ...strings({ locale, file: 'about' }),
                ...strings({ locale, file: 'home' })
            ];

            // Act
            const offenders = copy.filter((value) =>
                /plataforma l[ií]der|leading platform|world's best|mejores destinos del mundo/i.test(
                    value
                )
            );

            // Assert
            expect(offenders).toEqual([]);
        });

        it('does not sell a fixed monthly price to providers', () => {
            // Arrange
            const copy = ['home', 'pricing', 'owners', 'experience', 'venue', 'publish', 'benefits']
                .flatMap((file) => strings({ locale, file }))
                .filter((value) => value.length > 0);

            // Act
            const offenders = copy.filter((value) =>
                /mensual fijo|fijo mensual|monto mensual fijo|precio fijo|fixed monthly|flat price|monthly fixed|mensal fixo|fixo mensal|pre[cç]o fixo/i.test(
                    value
                )
            );

            // Assert
            expect(offenders).toEqual([]);
        });

        it('keeps the trial-day placeholders in the landing FAQ answers', () => {
            // Arrange
            const keys = ['a1_one', 'a1_other'];

            // Act / Assert
            for (const file of ['experience', 'venue']) {
                for (const key of keys) {
                    const [value = ''] = strings({ locale, file, path: `landing.faq.${key}` });
                    expect(value).toContain('{{count}}');
                }
            }
        });

        it('no longer ships the dead booking-era keys', () => {
            // Arrange
            const dead = [
                { file: 'home', path: 'about.feature1' },
                { file: 'home', path: 'about.feature2' },
                { file: 'accommodations', path: 'detail.bookNow' },
                { file: 'accommodations', path: 'emptySuggestion.popular' },
                { file: 'benefits', path: 'tourists' },
                { file: 'benefits', path: 'owners' },
                { file: 'benefits', path: 'membership' },
                { file: 'benefits', path: 'benefits.bestPrices' },
                { file: 'benefits', path: 'benefits.freeCancellation' },
                { file: 'benefits', path: 'benefits.pointsProgram' },
                { file: 'benefits', path: 'benefits.exclusiveOffers' },
                { file: 'benefits', path: 'benefits.verifiedAccommodations' }
            ];

            // Act
            const stillThere = dead.filter((entry) => exists({ locale, ...entry }));

            // Assert
            expect(stillThere).toEqual([]);
        });
    });
});
