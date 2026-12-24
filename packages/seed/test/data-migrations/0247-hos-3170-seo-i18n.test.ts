/**
 * Tests for 0247 (HOS-3170): en/pt SEO overrides for the rows HOS-3097 translated.
 *
 * Covers the frozen payload (scope, Spanish sources, per-locale bounds, wording),
 * the dual-write baseline (fresh DB == migrated DB) and the live backfill guards
 * (stale Spanish, existing translation, missing row, idempotency).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SeoSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { EVENTS as CONFIRMED_EVENTS } from '../../src/data-migrations/0027-add-confirmed-events-entre-rios-2026';
import { EVENTS as ESTIMATED_EVENTS } from '../../src/data-migrations/0028-add-estimated-events-entre-rios';
import { translationPayload } from '../../src/data-migrations/0239-hos-3097-translations';
import {
    buildSeoI18nPatch,
    meta,
    SEO_META_FIELD,
    type SeoTranslationEntry,
    seoTranslationPayload,
    up
} from '../../src/data-migrations/0247-hos-3170-seo-i18n';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';
import { buildCtx, type Live, type Row } from './__helpers__/0239-translations-fake';
import { seoBefore0250 } from './__helpers__/0250-serp-revert';
import { revertLocalityDestination } from './__helpers__/0251-locality-revert';

type Fixture = Readonly<Record<string, unknown>> & {
    readonly slug: string;
    readonly seo: Readonly<Record<string, unknown>>;
    readonly seoI18n?: unknown;
    readonly translationMeta?: Readonly<Record<string, unknown>>;
};

/** The baseline fixture as 0247 left it: 0250 (HOS-3088) later rewrote Larroque's `seo`, and 0251
 * (HOS-3211) the Concepción del Uruguay texts. */
function fixture(seedKey: string): Fixture {
    const parsed = JSON.parse(
        readFileSync(resolve(__dirname, `../../src/data/destination/${seedKey}.json`), 'utf8')
    ) as Fixture;
    const reverted = revertLocalityDestination({ seedKey, fixture: parsed });
    return { ...reverted, seo: seoBefore0250({ seedKey, seo: reverted.seo }) };
}

/** The fixture as a live DB holds it before 0247: no seoI18n, no SEO provenance. */
function beforeMigration(seedKey: string): Row {
    const { seoI18n: _seoI18n, translationMeta, ...rest } = fixture(seedKey);
    const { seoTitle: _title, seoDescription: _description, ...meta } = translationMeta ?? {};
    return { ...rest, deletedAt: null, seoI18n: null, translationMeta: meta };
}

const FORBIDDEN =
    /\b(?:pueblos?|pueblit[oa]s?|vilarejos?|cidadezinhas?|villages?|towns?|aldeias?)\b|little town/iu;

function emptyLive(): Live {
    return { destinations: new Map(), faqs: new Map(), posts: new Map(), events: new Map() };
}

const firstPost = seoTranslationPayload.posts[0] as SeoTranslationEntry;
const firstEvent = seoTranslationPayload.events[0] as SeoTranslationEntry;

describe('0247 HOS-3170 payload', () => {
    it('should cover exactly the rows HOS-3097 translated', () => {
        expect(seoTranslationPayload.destinations.map(({ seedKey }) => seedKey)).toEqual(
            translationPayload.destinations.map(({ seedKey }) => seedKey)
        );
        expect(seoTranslationPayload.posts.map(({ slug }) => slug).sort()).toEqual(
            translationPayload.posts.map(({ slug }) => slug).sort()
        );
        expect(seoTranslationPayload.events.map(({ slug }) => slug).sort()).toEqual(
            translationPayload.events.map(({ slug }) => slug).sort()
        );
        expect([
            seoTranslationPayload.destinations.length,
            seoTranslationPayload.posts.length,
            seoTranslationPayload.events.length
        ]).toEqual([29, 5, 16]);
    });

    it('should translate from the Spanish override each row actually carries', () => {
        for (const { seedKey, slug, es } of seoTranslationPayload.destinations) {
            const { seo, slug: fixtureSlug } = fixture(seedKey);
            expect(fixtureSlug, seedKey).toBe(slug);
            expect({ title: seo.title, description: seo.description }, seedKey).toEqual(es);
        }
        const dir = resolve(__dirname, '../../src/data-migrations/data/real-blog-posts');
        const posts = new Map(
            readdirSync(dir).map((name) => {
                const post = JSON.parse(readFileSync(resolve(dir, name), 'utf8')) as {
                    readonly slug: string;
                    readonly seo: unknown;
                };
                return [post.slug, post.seo] as const;
            })
        );
        for (const { slug, es } of seoTranslationPayload.posts) {
            expect(posts.get(slug), slug).toEqual(es);
        }
        const events = new Map(
            [...CONFIRMED_EVENTS, ...ESTIMATED_EVENTS].map(({ slug, seo }) => [slug, seo])
        );
        for (const { slug, es } of seoTranslationPayload.events) {
            expect(events.get(slug), slug).toEqual(es);
        }
    });

    it('should keep every en/pt override inside the SeoSchema bounds', () => {
        const all = [
            ...seoTranslationPayload.destinations,
            ...seoTranslationPayload.posts,
            ...seoTranslationPayload.events
        ];
        for (const entry of all) {
            for (const locale of ['en', 'pt'] as const) {
                const result = SeoSchema.safeParse(entry[locale]);
                expect(result.success, `${entry.slug}.${locale}`).toBe(true);
                expect(entry[locale].title, `${entry.slug}.${locale}`).not.toBe(entry.es.title);
            }
        }
    });

    it('should never describe a locality as a «pueblo», village or little town', () => {
        const offenders = [
            ...seoTranslationPayload.destinations,
            ...seoTranslationPayload.posts,
            ...seoTranslationPayload.events
        ].flatMap((entry) =>
            (['en', 'pt'] as const).flatMap((locale) =>
                [entry[locale].title, entry[locale].description]
                    .map((text) => text.replaceAll('Pueblo Liebig', ''))
                    .filter((text) => FORBIDDEN.test(text))
                    .map((text) => `${entry.slug}.${locale}: ${text}`)
            )
        );
        expect(offenders).toEqual([]);
    });
});

describe('0247 HOS-3170 baseline (dual-write)', () => {
    it.each(
        seoTranslationPayload.destinations.map((entry) => [entry.seedKey, entry] as const)
    )('%s: migrating the pre-0247 row yields the baseline fixture', (seedKey, entry) => {
        // Arrange
        const before = beforeMigration(seedKey);

        // Act
        const patch = buildSeoI18nPatch({ ...before, entry });

        // Assert
        const { seoI18n, translationMeta } = fixture(seedKey);
        expect(patch?.seoI18n).toEqual(seoI18n);
        expect(patch?.translationMeta).toEqual(translationMeta);
        expect(seoI18n).toEqual({ en: entry.en, pt: entry.pt });
    });

    it('should be a no-op over the baseline itself', () => {
        for (const entry of seoTranslationPayload.destinations) {
            expect(
                buildSeoI18nPatch({ ...fixture(entry.seedKey), entry }),
                entry.seedKey
            ).toBeNull();
        }
    });
});

describe('0247 HOS-3170 up()', () => {
    it('should declare a content-only migration that needs the new columns', () => {
        expect(meta.contentOnly).toBe(true);
        expect(meta.requiresColumns.map(({ table }) => table).sort()).toEqual([
            'destinations',
            'events',
            'posts'
        ]);
    });

    it('should write both locales on every row whose Spanish matches, and be idempotent', async () => {
        // Arrange
        const live = emptyLive();
        for (const entry of seoTranslationPayload.destinations) {
            live.destinations.set(
                deterministicFixtureId({ seedKey: `destination:${entry.seedKey}` }),
                beforeMigration(entry.seedKey)
            );
        }
        for (const entry of seoTranslationPayload.posts) {
            live.posts.set(entry.slug, { deletedAt: null, seo: { ...entry.es }, seoI18n: null });
        }
        for (const entry of seoTranslationPayload.events) {
            live.events.set(entry.slug, { deletedAt: null, seo: { ...entry.es }, seoI18n: null });
        }

        // Act
        const first = await up(buildCtx(live));
        const second = await up(buildCtx(live));

        // Assert
        expect(first.counts).toEqual({ rowsUpdated: 50, pairsWritten: 200, missingRows: 0 });
        expect(second.counts).toEqual({ rowsUpdated: 0, pairsWritten: 0, missingRows: 0 });
        expect(live.posts.get(firstPost.slug)?.seoI18n).toEqual({
            en: firstPost.en,
            pt: firstPost.pt
        });
        expect(live.events.get(firstEvent.slug)?.translationMeta).toMatchObject({
            [SEO_META_FIELD.title]: { en: { provider: 'agent' }, pt: { provider: 'agent' } },
            [SEO_META_FIELD.description]: { en: { autoTranslated: true } }
        });
    });

    it('should skip a key whose Spanish changed since review, and never touch `seo`', async () => {
        // Arrange: the Spanish title was edited (e.g. HOS-3088); the description was not.
        const live = emptyLive();
        const editedSeo = {
            title: 'Un título nuevo que escribió un editor',
            description: firstPost.es.description
        };
        live.posts.set(firstPost.slug, { deletedAt: null, seo: editedSeo, seoI18n: null });

        // Act
        const result = await up(buildCtx(live));

        // Assert
        const row = live.posts.get(firstPost.slug);
        expect(row?.seo).toEqual(editedSeo);
        expect(row?.seoI18n).toEqual({
            en: { description: firstPost.en.description },
            pt: { description: firstPost.pt.description }
        });
        expect(result.counts.pairsWritten).toBe(2);
    });

    it('should keep a translation an editor already wrote and its provenance', async () => {
        // Arrange
        const live = emptyLive();
        const editorTitle = 'An editor wrote this English title by hand';
        const editorMeta = { autoTranslated: false, translatedAt: '2026-12-01T00:00:00.000Z' };
        live.events.set(firstEvent.slug, {
            deletedAt: null,
            seo: { ...firstEvent.es },
            seoI18n: { en: { title: editorTitle } },
            translationMeta: { seoTitle: { en: editorMeta }, name: { en: editorMeta } }
        });

        // Act
        await up(buildCtx(live));

        // Assert
        const row = live.events.get(firstEvent.slug);
        expect(row?.seoI18n).toEqual({
            en: { title: editorTitle, description: firstEvent.en.description },
            pt: firstEvent.pt
        });
        expect(row?.translationMeta).toMatchObject({
            seoTitle: { en: editorMeta, pt: { autoTranslated: true } },
            name: { en: editorMeta }
        });
    });

    it('should count absent and soft-deleted rows as missing without writing', async () => {
        // Arrange
        const live = emptyLive();
        live.posts.set(firstPost.slug, {
            deletedAt: new Date('2026-12-01'),
            seo: { ...firstPost.es },
            seoI18n: null
        });

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts.missingRows).toBe(50);
        expect(live.posts.get(firstPost.slug)?.seoI18n).toBeNull();
    });
});
