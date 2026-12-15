/**
 * @file experience-type-collection.test.ts
 * @description Behaviour tests for the experience type landing helpers (HOS-3040).
 */
import { ExperienceTypeEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildExperienceTypeCollectionPath,
    buildExperienceTypeCollectionSitemapPath,
    EXPERIENCE_TYPE_SLUG_BY_ENUM,
    isExperienceTypeCollectionEmpty,
    listExperienceTypeCollections,
    resolveExperienceTypeCollection,
    resolveExperienceTypeCollectionCopy
} from '../../../src/lib/experience/experience-type-collection';

describe('experience type slugs', () => {
    it('has one URL-safe, unique slug per enum value', () => {
        const values = Object.values(ExperienceTypeEnum);
        const slugs = values.map((value) => EXPERIENCE_TYPE_SLUG_BY_ENUM[value]);

        expect(values.length).toBeGreaterThan(0);
        expect(new Set(slugs).size).toBe(values.length);
        for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    });

    it('lists every enum value once', () => {
        expect(listExperienceTypeCollections().map((c) => c.type)).toEqual(
            Object.values(ExperienceTypeEnum)
        );
    });
});

describe('resolveExperienceTypeCollection', () => {
    it('round-trips every canonical slug', () => {
        for (const { type, urlSlug } of listExperienceTypeCollections()) {
            expect(resolveExperienceTypeCollection({ urlSlug })).toEqual({ type, urlSlug });
        }
    });

    it('returns null for unreachable segments', () => {
        const traps: readonly (string | undefined)[] = [
            'Excursiones', // case matters
            'EXCURSION', // the enum value is not a URL slug
            'excursion', // singular, not the canonical slug
            'boat-trip',
            '',
            'tipo',
            undefined
        ];
        for (const urlSlug of traps) {
            expect(resolveExperienceTypeCollection({ urlSlug })).toBeNull();
        }
    });
});

describe('path builders', () => {
    it('builds the locale-prefixed path with trailing slash', () => {
        expect(
            buildExperienceTypeCollectionPath({ locale: 'en', type: ExperienceTypeEnum.BOAT_TRIP })
        ).toBe('/en/experiencias/tipo/paseos-en-lancha/');
    });

    it('builds the locale-agnostic sitemap path', () => {
        expect(
            buildExperienceTypeCollectionSitemapPath({ type: ExperienceTypeEnum.EXCURSION })
        ).toBe('/experiencias/tipo/excursiones/');
    });
});

describe('resolveExperienceTypeCollectionCopy', () => {
    it('fills type and destination into the shared template', () => {
        const t = ((key: string, _fallback?: string, params?: Record<string, string>) =>
            `${key}|${params?.type ?? ''}|${params?.destino ?? ''}`) as never;

        const copy = resolveExperienceTypeCollectionCopy({
            type: ExperienceTypeEnum.WINE_TASTING,
            destinationName: 'Colón',
            t
        });

        expect(copy.typeName).toContain('experience.collections.names.WINE_TASTING');
        expect(copy.pageTitle).toContain('experience.collections.pageTitle');
        expect(copy.pageTitle).toContain('|Colón');
        expect(copy.heading).toContain('experience.collections.heading');
    });
});

describe('isExperienceTypeCollectionEmpty', () => {
    it('is empty only after a successful zero-result fetch', () => {
        expect(isExperienceTypeCollectionEmpty({ fetchOk: true, total: 0 })).toBe(true);
        expect(isExperienceTypeCollectionEmpty({ fetchOk: true, total: 3 })).toBe(false);
        expect(isExperienceTypeCollectionEmpty({ fetchOk: false, total: 0 })).toBe(false);
    });
});
