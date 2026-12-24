/**
 * @fileoverview
 * Data migration: 0250-hos-3088-serp-curated
 *
 * HOS-3088: rewrites the Spanish curated SEO title and description (`seo.title`,
 * `seo.description`) of the pages with Search Console impressions whose snippet the owner
 * approved for a rewrite (`.specs/HOS-3088-*` CTR baseline). Seven 2027 events, two guides
 * and the Larroque destination. The 2026 events that already took place are left alone,
 * and so is the Fiesta Nacional de la Citricultura 2026: it is month-precision December
 * with no end date, so whether it already took place cannot be read from the data.
 *
 * Titles are stored without the « | Hospeda » brand suffix: the web adds it when the
 * result still fits 60 characters (`apps/web/src/lib/seo/detail-metadata.ts`). Every
 * description is 140-160 characters, and no text describes a locality as «pueblo».
 *
 * Each correction carries every value it may replace, as frozen text. A key is rewritten
 * only while the live value still equals one of them, so an editor's later change is
 * never overwritten and a second run changes nothing. Larroque accepts two previous
 * values: production still serves the pre-0239 «Pueblo Ferroviario» wording, while a
 * database that ran 0239 holds its «Localidad Ferroviaria» rewrite. Every other key of the
 * `seo` object is preserved.
 *
 * Baseline (dual-write): Larroque's fixture (`src/data/destination/020-destination-larroque.json`)
 * carries the new values. The events (0028) and the guides (0025) have no baseline fixture:
 * they come from content-only migrations, so this migration is what brings a fresh database
 * to the same state, hence `contentOnly`. Their en/pt `seo_i18n` translations (0247) now
 * describe the previous Spanish text; their `translation_meta` source hash no longer
 * matches, which is how they surface as stale.
 *
 * `group: 'required'`: the texts must reach production, and the production gate refuses
 * any pending `example` migration (see `prodGate.ts`).
 */
import { destinations, events, posts } from '@repo/db/schemas';
import { and, eq, isNull } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import payload from './data/0250-hos-3088-serp-curated.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity for this non-destructive, required content migration. */
export const meta = {
    name: '0250-hos-3088-serp-curated',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Which table a correction targets. */
export type SerpEntityKind = 'event' | 'post' | 'destination';

/** One rewritten SEO key: every value it may replace and the new value. */
export interface SerpSeoCorrection {
    readonly kind: SerpEntityKind;
    /** Event or post slug, or the destination fixture seed key. */
    readonly key: string;
    readonly field: 'title' | 'description';
    readonly previous: readonly string[];
    readonly next: string;
}

/** Frozen list of the SEO keys this migration rewrites. */
export const serpSeoCorrections = payload.corrections as readonly SerpSeoCorrection[];

/**
 * Applies the corrections to one `seo` object, skipping any key an editor changed.
 *
 * @param input.seo - The live `seo` JSONB value.
 * @param input.corrections - Corrections declared for this row.
 * @returns The patched object and how many keys changed (0 means leave the row alone).
 */
export function buildSerpSeoPatch({
    seo,
    corrections
}: {
    readonly seo: unknown;
    readonly corrections: readonly SerpSeoCorrection[];
}): { readonly seo: Readonly<Record<string, unknown>>; readonly keysCorrected: number } {
    const current =
        seo !== null && typeof seo === 'object' && !Array.isArray(seo)
            ? (seo as Readonly<Record<string, unknown>>)
            : {};
    const next: Record<string, unknown> = { ...current };
    let keysCorrected = 0;
    for (const correction of corrections) {
        const value = current[correction.field];
        if (typeof value !== 'string' || !correction.previous.includes(value)) continue;
        next[correction.field] = correction.next;
        keysCorrected += 1;
    }
    return { seo: next, keysCorrected };
}

/** Table and lookup column per kind. Destinations are found by their deterministic id. */
const TARGETS = {
    event: { table: events, match: events.slug },
    post: { table: posts, match: posts.slug },
    destination: { table: destinations, match: destinations.id }
} as const;

type Target = (typeof TARGETS)[SerpEntityKind];

/**
 * Rewrites the corrected keys of one row, under a row lock held until the runner commits.
 *
 * @param input - Migration context, the row's kind and key, and its corrections.
 * @returns How many keys were rewritten (0 when the row is missing, deleted or edited).
 */
async function patchRow({
    ctx,
    kind,
    key,
    corrections
}: {
    readonly ctx: SeedMigrationCtx;
    readonly kind: SerpEntityKind;
    readonly key: string;
    readonly corrections: readonly SerpSeoCorrection[];
}): Promise<number> {
    const { table, match }: Target = TARGETS[kind];
    const matchValue =
        kind === 'destination' ? deterministicFixtureId({ seedKey: `destination:${key}` }) : key;
    const rows = (await ctx.db
        .select({ seo: table.seo })
        .from(table)
        .where(and(eq(match as PgColumn, matchValue), isNull(table.deletedAt)))
        .for('update')) as readonly { readonly seo: unknown }[];
    const row = rows[0];
    if (!row) return 0;
    const patch = buildSerpSeoPatch({ seo: row.seo, corrections });
    if (patch.keysCorrected === 0) return 0;
    const updated = await ctx.db
        .update(table)
        .set({
            seo: patch.seo as typeof table.$inferInsert.seo,
            updatedAt: new Date(),
            updatedById: ctx.actor.id
        })
        .where(eq(match as PgColumn, matchValue))
        .returning({ id: table.id });
    return updated.length > 0 ? patch.keysCorrected : 0;
}

/**
 * Rewrites the approved SEO snippets of every row that still holds a known previous value.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many SEO keys and rows were rewritten.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const byRow = new Map<string, SerpSeoCorrection[]>();
    for (const correction of serpSeoCorrections) {
        const rowKey = `${correction.kind}:${correction.key}`;
        byRow.set(rowKey, [...(byRow.get(rowKey) ?? []), correction]);
    }

    let seoKeysCorrected = 0;
    let seoRowsUpdated = 0;
    for (const corrections of byRow.values()) {
        const [first] = corrections;
        if (!first) continue;
        const keys = await patchRow({ ctx, kind: first.kind, key: first.key, corrections });
        if (keys === 0) continue;
        seoKeysCorrected += keys;
        seoRowsUpdated += 1;
    }

    return {
        summary: `Rewrote ${seoKeysCorrected} curated SEO key(s) across ${seoRowsUpdated} row(s) for HOS-3088`,
        counts: { seoKeysCorrected, seoRowsUpdated }
    };
}
