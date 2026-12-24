/**
 * @fileoverview
 * Data migration: 0252-hos-3220-locality-wording
 *
 * HOS-3220: the owner rule is that a locality is never a «pueblo» / «pueblito» unless the word is
 * part of a proper name (Pueblo Liebig) or means «people» (pueblos originarios). HOS-3211 (0251)
 * fixed the posts and destinations; this migration fixes the two other catalogs that reach a
 * live database and carried the same wording:
 *
 * 1. Twelve points of interest (`description` and the Spanish `description_i18n`), for example
 *    «Principal templo católico del pueblo» and «identidad fundacional del pueblo», and one
 *    keyword («pueblo isleño», Arroyo Martínez).
 * 2. The `central_area` feature description («centro de la ciudad o pueblo», es, en and pt:
 *    the seed ships the same Spanish sentence in the three locales).
 *
 * Accommodations, events and bookmarks also carried the wording, but they are demo-only
 * fixtures (exempt in `scripts/check-seed-dual-write.sh`) and only their baseline changed.
 *
 * Baseline (dual-write): `data/pointOfInterest/*.json` and `data/feature/006-*.json` carry the
 * corrected text, so a migrated row ends byte-identical to a fresh one and, on a fresh
 * database, this migration finds nothing to change. The frozen fragments live in
 * `data/0252-hos-3220-locality-wording.json`.
 *
 * Translations: the seeded POIs have no en/pt text and an empty `translation_meta`, so there is
 * no source hash to move. A POI that gained a translation later keeps its stored hash, which no
 * longer matches the new Spanish text, so it stays flagged as needing a review.
 *
 * `group: 'required'`: both catalogs are required seed data and must reach production.
 *
 * Guards, so an operator edit is never overwritten and a second run changes nothing: a row is
 * read once, every old fragment it still contains is replaced in memory, and the row is written
 * once, only while every patched column still holds the value that was read. A fragment an
 * editor already rewrote is simply not found.
 */
import { features, pointsOfInterest } from '@repo/db/schemas';
import type { I18nText } from '@repo/schemas';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import {
    applyFragmentFixesToJson,
    groupBy,
    unchanged
} from './0249-hos-3193-example-post-facts.js';
import payload from './data/0252-hos-3220-locality-wording.json';
import { applyFragmentFixes, type FragmentFix } from './helpers/fragmentFixes.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity: a non-destructive text correction whose baseline is already corrected. */
export const meta = {
    name: '0252-hos-3220-locality-wording',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** A frozen fragment replacement in a point of interest. */
export interface LocalityPoiFix extends FragmentFix {
    /** Point-of-interest slug. */
    readonly slug: string;
    /** `description` patches the text column and the Spanish `description_i18n`. */
    readonly field: 'description' | 'keywords';
}

/** A frozen fragment replacement in a catalog feature description (es, en and pt). */
export interface LocalityFeatureFix extends FragmentFix {
    /** Feature slug. */
    readonly slug: string;
}

/** Frozen fragment replacements in points of interest. */
export const localityPoiFixes = payload.pointsOfInterest as readonly LocalityPoiFix[];

/** Frozen fragment replacements in feature descriptions. */
export const localityFeatureFixes = payload.features as readonly LocalityFeatureFix[];

/** Write guard for a `text[]` column: it still holds the array that was read. */
function keywordsUnchanged({ value }: { readonly value: readonly string[] | null }): SQL {
    if (value === null) return isNull(pointsOfInterest.keywords);
    const items = sql.join(
        value.map((item) => sql`${item}`),
        sql`, `
    );
    return sql`${pointsOfInterest.keywords} = ARRAY[${items}]::text[]`;
}

/**
 * Patches one point of interest, only while each patched column still holds the value read.
 *
 * @param input - Migration context, POI slug, its fixes and the audit timestamp.
 * @returns How many fragments were rewritten (0 when the row is missing or already fixed).
 */
async function patchPoi({
    ctx,
    slug,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly slug: string;
    readonly fixes: readonly LocalityPoiFix[];
    readonly now: Date;
}): Promise<number> {
    const [row] = await ctx.db
        .select({
            description: pointsOfInterest.description,
            descriptionI18n: pointsOfInterest.descriptionI18n,
            keywords: pointsOfInterest.keywords
        })
        .from(pointsOfInterest)
        .where(eq(pointsOfInterest.slug, slug))
        .limit(1);
    if (!row) return 0;

    const descriptionFixes = fixes.filter((fix) => fix.field === 'description');
    const keywordFixes = fixes.filter((fix) => fix.field === 'keywords');
    const guards: SQL[] = [];
    const changes: {
        description?: string;
        descriptionI18n?: I18nText | null;
        keywords?: string[];
    } = {};
    let applied = 0;
    // The text column and its Spanish i18n twin carry the same fragment: count it once.
    let descriptionApplied = 0;

    if (row.description !== null && descriptionFixes.length > 0) {
        const patched = applyFragmentFixes({ value: row.description, fixes: descriptionFixes });
        if (patched.applied > 0) {
            changes.description = patched.value;
            guards.push(
                unchanged({
                    column: pointsOfInterest.description,
                    value: row.description,
                    json: false
                })
            );
            descriptionApplied = Math.max(descriptionApplied, patched.applied);
        }
    }
    if (row.descriptionI18n !== null && descriptionFixes.length > 0) {
        const patched = applyFragmentFixesToJson({
            value: row.descriptionI18n,
            fixes: descriptionFixes
        });
        if (patched.applied > 0) {
            changes.descriptionI18n = patched.value as I18nText;
            guards.push(
                unchanged({
                    column: pointsOfInterest.descriptionI18n,
                    value: row.descriptionI18n,
                    json: true
                })
            );
            descriptionApplied = Math.max(descriptionApplied, patched.applied);
        }
    }
    if (row.keywords !== null && keywordFixes.length > 0) {
        let found = 0;
        const next = row.keywords.map((keyword) => {
            const patched = applyFragmentFixes({ value: keyword, fixes: keywordFixes });
            found += patched.applied;
            return patched.value;
        });
        if (found > 0) {
            changes.keywords = next;
            guards.push(keywordsUnchanged({ value: row.keywords }));
            applied += found;
        }
    }
    applied += descriptionApplied;
    if (applied === 0) return 0;

    const written = await ctx.db
        .update(pointsOfInterest)
        .set({ ...changes, updatedAt: now, updatedById: ctx.actor.id })
        .where(and(eq(pointsOfInterest.slug, slug), isNull(pointsOfInterest.deletedAt), ...guards))
        .returning({ id: pointsOfInterest.id });
    return written.length > 0 ? applied : 0;
}

/**
 * Patches one feature description (es, en and pt) in a single guarded write.
 *
 * @param input - Migration context, feature slug, its fixes and the audit timestamp.
 * @returns How many fragments were rewritten (0 when the row is missing or already fixed).
 */
async function patchFeature({
    ctx,
    slug,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly slug: string;
    readonly fixes: readonly LocalityFeatureFix[];
    readonly now: Date;
}): Promise<number> {
    const [row] = await ctx.db
        .select({ description: features.description })
        .from(features)
        .where(eq(features.slug, slug))
        .limit(1);
    if (!row || row.description === null) return 0;

    const patched = applyFragmentFixesToJson({ value: row.description, fixes });
    if (patched.applied === 0) return 0;

    const written = await ctx.db
        .update(features)
        .set({
            description: patched.value as I18nText,
            updatedAt: now,
            updatedById: ctx.actor.id
        })
        .where(
            and(
                eq(features.slug, slug),
                isNull(features.deletedAt),
                unchanged({ column: features.description, value: row.description, json: true })
            )
        )
        .returning({ id: features.id });
    return written.length > 0 ? patched.applied : 0;
}

/**
 * Replaces «pueblo» wording for a locality in the points of interest and in the `central_area`
 * feature, skipping anything an operator already changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many POI and feature fragments were rewritten.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();

    let poiFragmentsUpdated = 0;
    for (const [slug, fixes] of groupBy(localityPoiFixes, (fix) => fix.slug)) {
        poiFragmentsUpdated += await patchPoi({ ctx, slug, fixes, now });
    }

    let featureFragmentsUpdated = 0;
    for (const [slug, fixes] of groupBy(localityFeatureFixes, (fix) => fix.slug)) {
        featureFragmentsUpdated += await patchFeature({ ctx, slug, fixes, now });
    }

    return {
        summary: `Corrected ${poiFragmentsUpdated} fragment(s) in points of interest and ${featureFragmentsUpdated} in feature descriptions`,
        counts: { poiFragmentsUpdated, featureFragmentsUpdated }
    };
}
