import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SeoSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { translationPayload, up } from '../../src/data-migrations/0239-hos-3097-translations';
import {
    buildSeoPatch,
    type SeoCorrection,
    seoCorrections
} from '../../src/data-migrations/helpers/hos-3097-seo-corrections';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';
import { buildCtx, type Live, type Row, snapshot } from './__helpers__/0239-translations-fake';
import { seoBefore0250 } from './__helpers__/0250-serp-revert';

const PUEBLO = /\b(?:pueblos?|pueblit[oa]s?|pueblerin[oa]s?)\b/i;

interface Fixture {
    readonly slug: string;
    readonly seo: Readonly<Record<string, unknown>>;
}

/** The baseline fixture as 0239 left it: 0250 (HOS-3088) later rewrote Larroque's `seo`. */
function fixture(seedKey: string): Fixture {
    const parsed = JSON.parse(
        readFileSync(resolve(__dirname, `../../src/data/destination/${seedKey}.json`), 'utf8')
    ) as Fixture;
    return { ...parsed, seo: seoBefore0250({ seedKey, seo: parsed.seo }) };
}

function asText(value: SeoCorrection['previous']): string {
    return Array.isArray(value) ? value.join(' | ') : (value as string);
}

/** The `seo` object a live DB holds before 0239: the baseline with every correction undone. */
function liveSeo(seedKey: string): Record<string, unknown> {
    const seo: Record<string, unknown> = { ...fixture(seedKey).seo, extraKey: 'kept' };
    for (const correction of seoCorrections.filter((entry) => entry.seedKey === seedKey)) {
        seo[correction.key] = correction.previous;
    }
    return seo;
}

function liveWithSeo(): Live {
    const destinations = new Map<string, Row>();
    for (const seedKey of new Set(seoCorrections.map((entry) => entry.seedKey))) {
        destinations.set(deterministicFixtureId({ seedKey: `destination:${seedKey}` }), {
            id: seedKey,
            deletedAt: null,
            seo: liveSeo(seedKey)
        });
    }
    return { destinations, faqs: new Map(), posts: new Map(), events: new Map() };
}

function rowFor(live: Live, seedKey: string): Row {
    const row = live.destinations.get(
        deterministicFixtureId({ seedKey: `destination:${seedKey}` })
    );
    if (!row) throw new Error(`Missing row ${seedKey}`);
    return row;
}

describe('0239 HOS-3097 SEO overrides: corrections and baseline', () => {
    it('declares the 12 reviewed keys of 8 destinations, each inside the measured scope', () => {
        // Arrange
        const keys = seoCorrections.map(({ seedKey, key }) => `${seedKey}:${key}`);
        const scope = new Set(translationPayload.destinations.map(({ seedKey }) => seedKey));

        // Assert
        expect(seoCorrections).toHaveLength(12);
        expect(new Set(keys).size).toBe(12);
        expect(new Set(seoCorrections.map(({ seedKey }) => seedKey)).size).toBe(8);
        for (const correction of seoCorrections) {
            expect(scope.has(correction.seedKey), correction.seedKey).toBe(true);
            expect(fixture(correction.seedKey).slug).toBe(correction.slug);
        }
    });

    it('drops every «pueblo» from the previous value and keeps proper names', () => {
        for (const { seedKey, key, previous, next } of seoCorrections) {
            const label = `${seedKey}.${key}`;
            expect(asText(previous), label).toMatch(PUEBLO);
            expect(asText(next).replaceAll('Pueblo Liebig', ''), label).not.toMatch(PUEBLO);
            expect(asText(next).split('Pueblo Liebig').length, label).toBe(
                asText(previous).split('Pueblo Liebig').length
            );
        }
    });

    it('matches the baseline fixtures and stays within the SeoSchema length bounds', () => {
        for (const { seedKey, key, next } of seoCorrections) {
            const { seo } = fixture(seedKey);
            expect(seo[key], `${seedKey}.${key}`).toEqual(next);
            // SeoSchema: title 30-60 chars, description 70-160 chars (keywords are legacy).
            const parsed = SeoSchema.safeParse({ title: seo.title, description: seo.description });
            expect(parsed.error?.issues ?? [], seedKey).toEqual([]);
        }
    });

    it('never patches a missing or non-object seo value', () => {
        expect(buildSeoPatch({ seo: null, corrections: seoCorrections }).keysCorrected).toBe(0);
    });
});

describe('0239 HOS-3097 SEO overrides: up()', () => {
    it('rewrites every key still holding the reviewed value, keeps other keys, then is idempotent', async () => {
        // Arrange
        const live = liveWithSeo();

        // Act
        const first = await up(buildCtx(live));
        const afterFirst = snapshot(live);
        const second = await up(buildCtx(live));

        // Assert
        expect(first.counts).toMatchObject({ seoKeysCorrected: 12, seoRowsUpdated: 8 });
        for (const { seedKey, key, next } of seoCorrections) {
            const row = rowFor(live, seedKey);
            expect((row.seo as Record<string, unknown>)[key], `${seedKey}.${key}`).toEqual(next);
            expect(row.seo).toMatchObject({ extraKey: 'kept' });
            expect(row.updatedById).toBeDefined();
        }
        expect(second.counts).toMatchObject({ seoKeysCorrected: 0, seoRowsUpdated: 0 });
        expect(snapshot(live)).toEqual(afterFirst);
    });

    it('leaves an edited SEO key alone while correcting its untouched siblings', async () => {
        // Arrange
        const live = liveWithSeo();
        const larroque = rowFor(live, '020-destination-larroque');
        const editedKeywords = [
            ...((larroque.seo as Record<string, unknown>).keywords as string[]),
            'agregada por un editor'
        ];
        larroque.seo = { ...(larroque.seo as Record<string, unknown>), keywords: editedKeywords };
        const ceibas = rowFor(live, '022-destination-ceibas');
        ceibas.seo = { ...(ceibas.seo as Record<string, unknown>), description: 'Editada a mano.' };
        const deleted = rowFor(live, '006-destination-ibicuy');
        deleted.deletedAt = new Date('2026-12-01T00:00:00.000Z');
        const deletedBefore = structuredClone(deleted);

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts).toMatchObject({ seoKeysCorrected: 9, seoRowsUpdated: 6 });
        const larroqueNext = (key: string) =>
            seoCorrections.find(
                (entry) => entry.seedKey === '020-destination-larroque' && entry.key === key
            )?.next;
        expect(larroque.seo).toMatchObject({
            title: larroqueNext('title'),
            description: larroqueNext('description'),
            keywords: editedKeywords
        });
        expect(ceibas.seo).toMatchObject({ description: 'Editada a mano.' });
        expect(ceibas.updatedById).toBeUndefined();
        expect(deleted).toEqual(deletedBefore);
    });
});
