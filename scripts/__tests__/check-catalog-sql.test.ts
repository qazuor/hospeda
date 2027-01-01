/**
 * @fileoverview
 * TEST:V1:5 (AC:V1:4): GUARD:G18 is green over the repo's migrations with the
 * regenerated SQL, and red, on purpose, when a key is added to the code catalog
 * without regenerating: the red names the load (the key table) and the key.
 *
 * Also pins that `scripts/generate-catalog-sql.ts` reproduces the INSERT rows of
 * `0129_gorgeous_storm.sql` byte for byte, and that the guard folds the WHOLE
 * migration history (a later migration that inserts the regenerated key turns it
 * green again), not one file.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { CatalogKeyDefinition } from '../../packages/schemas/src/catalog/key-attributes.js';
import { CATALOG_KEY_DEFINITIONS } from '../../packages/schemas/src/catalog/key-catalog.js';
import { run, splitStatements } from '../check-catalog-sql.js';
import { buildCatalogKeyLoad, buildVerticalLoad, renderInsert } from '../generate-catalog-sql.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIGRATION_0129 = path.join(REPO_ROOT, 'packages/db/src/migrations/0129_gorgeous_storm.sql');
const MIGRATION_0140 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0140_misty_captain_britain.sql'
);
const MIGRATION_0202 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0202_hos_2105_faq_draft_catalog.sql'
);
const MIGRATION_0251 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0251_hos2589_promotion_catalog_keys.sql'
);
const MIGRATION_0252 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0252_hos2184_ai_assistant_access_catalog.sql'
);

const NEW_KEY: CatalogKeyDefinition = {
    key: 'zz_new_capability',
    kind: 'entitlement',
    scope: 'vertical',
    aggregationStrategy: 'MAX',
    enforcementStrategy: 'NONE',
    keyClass: 'COMMERCIAL',
    countingWindow: null
};

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Writes migration files into a fresh directory and returns it. */
function migrationsDir({ files }: { readonly files: Readonly<Record<string, string>> }): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'g18-'));
    tempDirs.push(dir);
    mkdirSync(dir, { recursive: true });
    for (const [name, sql] of Object.entries(files)) writeFileSync(path.join(dir, name), sql);
    return dir;
}

/** A green history: the original catalog, the later activation key, and an unrelated migration. */
const MIGRATION_0268 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0268_hos2185_whatsapp_catalog_keys.sql'
);

const MIGRATION_0273 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0273_hos2783_counting_window.sql'
);
const SQL_0273 = readFileSync(MIGRATION_0273, 'utf8');
const MIGRATION_0277 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0277_hos2033_video_catalog_key.sql'
);

// HOS-3066: the venue and experience video keys (and their add-ons, which these loads ignore).
const MIGRATION_0298 = path.join(
    REPO_ROOT,
    'packages/db/src/migrations/0298_hos3066_video_upload_catalog.sql'
);

const GREEN = {
    '0001_unrelated.sql': 'CREATE TABLE "x" ("id" integer);\n',
    '0129_gorgeous_storm.sql': readFileSync(MIGRATION_0129, 'utf8'),
    '0140_misty_captain_britain.sql': readFileSync(MIGRATION_0140, 'utf8'),
    '0202_hos_2105_faq_draft_catalog.sql': readFileSync(MIGRATION_0202, 'utf8'),
    '0251_hos2589_promotion_catalog_keys.sql': readFileSync(MIGRATION_0251, 'utf8'),
    '0252_hos2184_ai_assistant_access_catalog.sql': readFileSync(MIGRATION_0252, 'utf8'),
    '0268_hos2185_whatsapp_catalog_keys.sql': readFileSync(MIGRATION_0268, 'utf8'),
    '0273_hos2783_counting_window.sql': SQL_0273,
    '0277_hos2033_video_catalog_key.sql': readFileSync(MIGRATION_0277, 'utf8'),
    '0298_hos3066_video_upload_catalog.sql': readFileSync(MIGRATION_0298, 'utf8'),
    '0312_melodic_wonder_man.sql': readFileSync(
        path.join(REPO_ROOT, 'packages/db/src/migrations/0312_melodic_wonder_man.sql'),
        'utf8'
    ),
    '0314_hos_2259_venue_nightlife_catalog_keys.sql': readFileSync(
        path.join(
            REPO_ROOT,
            'packages/db/src/migrations/0314_hos_2259_venue_nightlife_catalog_keys.sql'
        ),
        'utf8'
    ),
    // HOS-2738: the quota keys max_venue_active_events and max_experience_departures became SUM.
    '0315_hos2738_addon_catalog_batch.sql': readFileSync(
        path.join(REPO_ROOT, 'packages/db/src/migrations/0315_hos2738_addon_catalog_batch.sql'),
        'utf8'
    ),
    // HOS-2706: the «Solo VIP» add-on.
    '0316_hos2706_solo_vip_addon.sql': readFileSync(
        path.join(REPO_ROOT, 'packages/db/src/migrations/0316_hos2706_solo_vip_addon.sql'),
        'utf8'
    ),
    // HOS-2286: the +100 guest-list pack and the SUM aggregation of its limit key.
    '0319_hos2286_guest_list_pack.sql': readFileSync(
        path.join(REPO_ROOT, 'packages/db/src/migrations/0319_hos2286_guest_list_pack.sql'),
        'utf8'
    ),
    // HOS-2288: the featured-event add-on and its `featured_event` key.
    '0332_hos2288_featured_event_addon.sql': readFileSync(
        path.join(REPO_ROOT, 'packages/db/src/migrations/0332_hos2288_featured_event_addon.sql'),
        'utf8'
    ),
    // HOS-55: the unit keys of complexes and hotels.
    '0349_hos55_unit_catalog_keys.sql': readFileSync(
        path.join(REPO_ROOT, 'packages/db/src/migrations/0349_hos55_unit_catalog_keys.sql'),
        'utf8'
    ),
    '0254_hos2495_listing_photo_keys_and_packs.sql': readFileSync(
        path.join(
            REPO_ROOT,
            'packages/db/src/migrations/0254_hos2495_listing_photo_keys_and_packs.sql'
        ),
        'utf8'
    )
};

describe('scripts/generate-catalog-sql.ts', () => {
    it('reproduces the original INSERT statements of 0129_gorgeous_storm.sql byte for byte', () => {
        const migration = readFileSync(MIGRATION_0129, 'utf8');
        const compared = migration.slice(migration.indexOf('INSERT INTO'));
        // Later keys do not change the original 0129 INSERT.
        const originalKeys = buildCatalogKeyLoad({
            definitions: CATALOG_KEY_DEFINITIONS.filter(
                (d) =>
                    ![
                        'activate_trial',
                        'ai_faq_draft',
                        'max_ai_faq_draft_per_month',
                        // HOS-2589 (0251).
                        'vip_only_promotions',
                        'max_free_visible_promotions',
                        // HOS-2184 (0252).
                        'ai_assistant_access',
                        // HOS-2185 (0268).
                        'whatsapp_assistant_access',
                        'max_whatsapp_interactions_per_month',
                        // HOS-2033 (0277).
                        'can_upload_accommodation_video',
                        'max_photos_per_venue',
                        'max_photos_per_experience',
                        // HOS-2783 (0273).
                        'max_whatsapp_interactions_per_trial',
                        // HOS-3066 (0298).
                        'can_upload_venue_video',
                        'can_upload_experience_video',
                        'manage_experience_departures',
                        'max_experience_departures',
                        // HOS-2259 (0314).
                        'venue_event_recurrence',
                        'venue_event_notifications',
                        'venue_event_stats',
                        'venue_guest_list',
                        'venue_reservations',
                        'venue_group_reservations',
                        'max_venue_active_events',
                        'max_venue_event_notifications_per_month',
                        'max_venue_guest_list_size',
                        // HOS-2288 (0324).
                        'featured_event',
                        // HOS-55 (0349).
                        'view_unit_stats',
                        'max_complex_units',
                        'max_hotel_rooms',
                        'max_photos_per_unit'
                    ].includes(d.key)
            )
        });
        // 0129 predates the counting_window column (HOS-2783): render its six columns.
        const sixColumns = {
            ...originalKeys,
            columns: originalKeys.columns.slice(0, 6),
            rows: originalKeys.rows.map((row) => row.slice(0, 6))
        };

        expect(
            `${renderInsert({ load: buildVerticalLoad() })}\n--> statement-breakpoint\n${renderInsert({ load: sixColumns })}\n`
        ).toBe(compared);
    });

    it('renders one row per code catalog key and one per vertical', () => {
        expect(buildCatalogKeyLoad().rows).toHaveLength(CATALOG_KEY_DEFINITIONS.length);
        expect(buildVerticalLoad().rows).toHaveLength(5);
    });
});

describe('TEST:V1:5 — GUARD:G18', () => {
    it('is green over the repository migrations', () => {
        const result = run();

        expect(result.output).toContain(`catalog_key ${CATALOG_KEY_DEFINITIONS.length} row(s)`);
        expect(result.exitCode).toBe(0);
    });

    it('is red when a key is added to the code catalog without regenerating, naming the load and the key', () => {
        const loads = [
            buildVerticalLoad(),
            buildCatalogKeyLoad({ definitions: [...CATALOG_KEY_DEFINITIONS, NEW_KEY] })
        ];

        const result = run({ migrationsDir: migrationsDir({ files: GREEN }), loads });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL load catalog_key (the entitlement/limit key table)');
        expect(result.output).toContain(
            `key '${NEW_KEY.key}' is in the code catalog but no migration inserts it`
        );
        expect(result.output).not.toContain('FAIL load vertical');
    });

    it('turns green again once a LATER migration inserts the regenerated row (cumulative history)', () => {
        const withKey = buildCatalogKeyLoad({ definitions: [NEW_KEY] });
        const loads = [
            buildVerticalLoad(),
            buildCatalogKeyLoad({ definitions: [...CATALOG_KEY_DEFINITIONS, NEW_KEY] })
        ];

        const result = run({
            migrationsDir: migrationsDir({
                files: { ...GREEN, '0131_new_key.sql': `${renderInsert({ load: withKey })}\n` }
            }),
            loads
        });

        expect(result.exitCode).toBe(0);
    });

    it('is red when an attribute changes in code, naming the key and the column', () => {
        const changed = CATALOG_KEY_DEFINITIONS.map((d) =>
            d.key === 'max_accommodations' ? { ...d, enforcementStrategy: 'ARCHIVE' as const } : d
        );

        const result = run({
            migrationsDir: migrationsDir({ files: GREEN }),
            loads: [buildCatalogKeyLoad({ definitions: changed })]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(
            "key 'max_accommodations' differs from 0129_gorgeous_storm.sql"
        );
        expect(result.output).toContain(
            'enforcement_strategy is "ARCHIVE" in code, "UNPUBLISH" in SQL'
        );
    });

    it('is red when a key is removed from the code but the migrations still insert it', () => {
        const removed = CATALOG_KEY_DEFINITIONS.filter((d) => d.key !== 'write_reviews');

        const result = run({
            migrationsDir: migrationsDir({ files: GREEN }),
            loads: [buildCatalogKeyLoad({ definitions: removed })]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(
            "key 'write_reviews' is inserted by 0129_gorgeous_storm.sql"
        );
    });

    it('is red on the vertical load when an activation event changes, naming that load', () => {
        const result = run({
            migrationsDir: migrationsDir({ files: GREEN }),
            loads: [
                buildVerticalLoad({
                    activationByVertical: {
                        accommodation: 'listing_published',
                        venue: 'listing_published',
                        experience: 'listing_published',
                        tourist: 'start_button_pressed',
                        partner: 'listing_published'
                    }
                })
            ]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL load vertical (the vertical table)');
        expect(result.output).toContain("key 'partner' differs");
    });

    it('fails closed on a statement it cannot fold into the row set', () => {
        const result = run({
            migrationsDir: migrationsDir({
                files: {
                    ...GREEN,
                    '0131_patch.sql':
                        "UPDATE \"catalog_key\" SET key_class = 'BASE' WHERE key IN ('ai_chat');\n"
                }
            }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(
            '0131_patch.sql: a statement writes "catalog_key" in a shape G18 cannot fold'
        );
    });

    it('HOS-2196 skips an UPDATE that assigns only columns the load does not compare, and stays red on a compared one', () => {
        const green = run({
            migrationsDir: migrationsDir({
                files: {
                    ...GREEN,
                    '0131_patch.sql':
                        'UPDATE "catalog_key" SET "payment_methods" = ARRAY[\'CARD\', \'MANUAL\']::text[] WHERE "scope" = \'global\';\n'
                }
            }),
            loads: [buildCatalogKeyLoad()]
        });
        const red = run({
            migrationsDir: migrationsDir({
                files: {
                    ...GREEN,
                    '0131_patch.sql':
                        'UPDATE "catalog_key" SET "payment_methods" = \'x\', "key_class" = \'BASE\' WHERE "scope" = \'global\';\n'
                }
            }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(green.exitCode).toBe(0);
        expect(red.exitCode).toBe(1);
        // HOS-2783: a single-equality WHERE is folded, so the red is the value diff.
        expect(red.output).toContain('key_class is "COMMERCIAL" in code, "BASE" in SQL');
    });

    it('is red when two migrations insert the same key', () => {
        const dup = buildCatalogKeyLoad({
            definitions: [
                CATALOG_KEY_DEFINITIONS.find((d) => d.key === 'ai_chat') as CatalogKeyDefinition
            ]
        });

        const result = run({
            migrationsDir: migrationsDir({
                files: { ...GREEN, '0131_dup.sql': `${renderInsert({ load: dup })}\n` }
            }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('inserted twice');
    });

    it('refuses an empty migrations directory instead of calling it clean', () => {
        const result = run({ migrationsDir: migrationsDir({ files: {} }) });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('no versioned migration found');
    });

    it('ignores comments, so the 0129 note stays outside the compared region', () => {
        const statements = splitStatements({
            sql: '-- INSERT INTO "catalog_key" note; with a semicolon\nINSERT INTO "t" ("a") VALUES (\'x;y\');\n'
        });

        expect(statements).toEqual(['INSERT INTO "t" ("a") VALUES (\'x;y\')']);
    });
});

/** GREEN without 0273's backfill UPDATE (the rest of the file intact). */
function withoutBackfill(): Record<string, string> {
    const sql = SQL_0273.replace(
        /UPDATE "catalog_key" SET "counting_window" = 'calendar_month' WHERE "kind" = 'limit';/,
        ''
    );
    expect(sql).not.toBe(SQL_0273);
    return { ...GREEN, '0273_hos2783_counting_window.sql': sql };
}

describe('HOS-2783 — G18 folds the single-equality UPDATE and nothing wider', () => {
    it('is green over the real history, backfill included (positive control)', () => {
        const result = run({
            migrationsDir: migrationsDir({ files: GREEN }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(0);
    });

    it('AC-3: is red without the backfill, naming catalog_key, a limit key and counting_window', () => {
        const result = run({
            migrationsDir: migrationsDir({ files: withoutBackfill() }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL load catalog_key (the entitlement/limit key table)');
        expect(result.output).toContain(
            'key \'max_accommodations\' differs from 0129_gorgeous_storm.sql: counting_window is "calendar_month" in code, null in SQL'
        );
    });

    it('AC-4: fails closed on a compound WHERE over counting_window', () => {
        const result = run({
            migrationsDir: migrationsDir({
                files: {
                    ...withoutBackfill(),
                    '0275_patch.sql':
                        'UPDATE "catalog_key" SET "counting_window" = \'calendar_month\' WHERE "kind" = \'limit\' AND "scope" = \'vertical\';\n'
                }
            }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(
            '0275_patch.sql: a statement writes "catalog_key" in a shape G18 cannot fold'
        );
    });

    it('fails closed on an UPDATE of a compared column without WHERE', () => {
        const result = run({
            migrationsDir: migrationsDir({
                files: {
                    ...withoutBackfill(),
                    '0275_patch.sql':
                        'UPDATE "catalog_key" SET "counting_window" = \'calendar_month\';\n'
                }
            }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('cannot fold');
    });

    it('is red when an entitlement row ends up with a non-null counting_window', () => {
        const result = run({
            migrationsDir: migrationsDir({
                files: {
                    ...GREEN,
                    '0275_patch.sql':
                        'UPDATE "catalog_key" SET "counting_window" = \'calendar_month\' WHERE "kind" = \'entitlement\';\n'
                }
            }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(
            'key \'publish_venue\' differs from 0129_gorgeous_storm.sql: counting_window is null in code, "calendar_month" in SQL'
        );
    });

    it('applies the fold only to rows inserted BEFORE the UPDATE', () => {
        const result = run({
            migrationsDir: migrationsDir({
                files: {
                    ...GREEN,
                    '0001_unrelated.sql':
                        'UPDATE "catalog_key" SET "counting_window" = \'trial_period\' WHERE "kind" = \'limit\';\n'
                }
            }),
            loads: [buildCatalogKeyLoad()]
        });

        expect(result.exitCode).toBe(0);
    });
});
