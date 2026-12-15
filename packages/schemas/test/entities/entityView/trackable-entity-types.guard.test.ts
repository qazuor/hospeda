/**
 * Guard: the list of trackable entity types is declared in ONE place.
 *
 * ## The trap (HOS-1188)
 *
 * `TRACKABLE_ENTITY_TYPES` (`entityView.schema.ts`) is the authoritative list of
 * entity types that can record views. `entityView.service.ts` kept a SECOND,
 * hand-written copy with three of the six values; `normalizeAdminSummary` and
 * `gapFillDailySeries` iterate that copy, so the admin views summary silently
 * dropped venues, experiences and partners while the capture endpoint kept
 * accepting them. Nothing failed: the rows were simply never emitted.
 *
 * ## What this asserts
 *
 * No non-test source file under `apps/*\/src` or `packages/*\/src` declares an
 * array literal or a string-literal union that names THREE OR MORE trackable
 * entity types, unless it is the schema file itself or a listed exception.
 * Three is the threshold because every real copy of the list that has drifted
 * so far had at least three members, while pairs (`POST | EVENT`) are ordinary
 * domain subsets. Comments are stripped before scanning.
 *
 * Each exception names the DIFFERENT concept it models (bookmarks, QR subjects,
 * listing verticals...) or the follow-up that will remove it, and is matched by
 * the EXACT member set, so an excepted file cannot also grow a full-list copy.
 * An exception hit that no longer exists fails the test, so the list cannot rot.
 *
 * ## What this cannot see
 *
 * - A list of fewer than three members (a copy missing most of the types).
 * - A list built indirectly: `Object.values(EntityTypeEnum).filter(...)`, a
 *   `Set`, a `Record` keyed by type, or a list split across several arrays.
 * - A list whose members are not written as `EntityTypeEnum.X` or `'X'`
 *   (a renamed alias or a template string).
 * - Brackets nested inside the array (`[a, [b], c]`): the scan matches the
 *   innermost bracket pair only.
 * - Files outside `apps/*\/src` and `packages/*\/src` (scripts, SQL, JSON).
 * - Whether an excepted file's list SHOULD match the schema: the exception
 *   reason is a human claim, not something checked here.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../../../..');

/** Trackable members, as written in source. Keep in sync with the schema (asserted below). */
const TRACKABLE_NAMES = [
    'ACCOMMODATION',
    'POST',
    'EVENT',
    'VENUE',
    'EXPERIENCE',
    'PARTNER'
] as const;

const SCHEMA_FILE = 'packages/schemas/src/entities/entityView/entityView.schema.ts';

interface ListException {
    /** Exact hits this file may contain, as `<array|union>: <sorted members>`. Anything else fails. */
    readonly allowed: readonly string[];
    readonly reason: string;
}

const T3 = 'ACCOMMODATION,EVENT,POST';
const LISTING3 = 'ACCOMMODATION,EXPERIENCE,VENUE';
const LISTING4 = 'ACCOMMODATION,EXPERIENCE,PARTNER,VENUE';
const BOOKMARK5 = 'ACCOMMODATION,EVENT,EXPERIENCE,POST,VENUE';
const FAVORITE4 = 'EVENT,EXPERIENCE,POST,VENUE';

/**
 * Files allowed to name three or more trackable types, each with the reason.
 * Exceptions are matched by the EXACT member set, not by file: a file that is
 * excepted for its listing-stats subset still fails if it grows a copy of the
 * full list (that is precisely how `entityView.service.ts` caused HOS-1188).
 */
const EXCEPTIONS: Readonly<Record<string, ListException>> = {
    'apps/admin/src/components/dashboards/widgets/ViewsWidget.tsx': {
        allowed: [`union: ${T3}`, `array: ${T3}`],
        reason: 'PENDING: dashboard KPI trio reads three of the summary rows by design until the card is redesigned for six types.'
    },
    'apps/admin/src/lib/dashboard-sources/admin.ts': {
        allowed: [`union: ${T3}`, `array: ${T3}`],
        reason: 'PENDING: same dashboard KPI trio as ViewsWidget.tsx; it ignores the extra summary rows.'
    },
    'apps/admin/src/hooks/use-views-batch.ts': {
        allowed: [`union: ${T3}`],
        reason: 'PENDING: the 30d views column exists only on the accommodation/post/event admin lists; widening it needs list wiring for the other verticals (follow-up, out of HOS-1188).'
    },
    'apps/admin/src/features/qr-codes/components/QrCodeListFilters.tsx': {
        allowed: [`array: ${LISTING3}`],
        reason: 'QR subjects (the three listing verticals), a different concept.'
    },
    'apps/api/src/routes/user-bookmark-collection/protected/getById.ts': {
        allowed: [`union: ${FAVORITE4}`, `array: ${BOOKMARK5}`],
        reason: 'Bookmarkable entity types, a different concept.'
    },
    'apps/web/src/lib/collection-entity-types.ts': {
        allowed: [`array: ${BOOKMARK5}`],
        reason: 'Bookmarkable entity types, a different concept.'
    },
    'packages/service-core/src/services/userBookmark/userBookmark.enrichment.ts': {
        allowed: [`union: ${FAVORITE4}`, `array: ${BOOKMARK5}`],
        reason: 'Bookmarkable entity types, a different concept.'
    },
    'packages/service-core/src/services/userBookmarkCollection/userBookmarkCollection.service.ts': {
        allowed: [`union: ${FAVORITE4}`, `array: ${BOOKMARK5}`],
        reason: 'Bookmarkable entity types, a different concept.'
    },
    'packages/analytics/src/catalog.ts': {
        allowed: [
            'array: ACCOMMODATION,EVENT,EXPERIENCE,PARTNER,POST,VENUE',
            'array: EXPERIENCE,PARTNER,VENUE',
            `array: ${LISTING4}`
        ],
        reason: 'Analytics catalog; parity of the full list with TRACKABLE_ENTITY_TYPES is enforced by apps/api/test/utils/analytics/catalog-parity.test.ts.'
    },
    'packages/schemas/src/entities/analytics/listing-traffic-stats.schema.ts': {
        allowed: [`array: ${LISTING4}`],
        reason: 'Listing verticals for traffic stats, a different concept.'
    },
    'packages/schemas/src/entities/entityInteraction/entityInteraction.schema.ts': {
        allowed: [`array: ${LISTING3}`],
        reason: 'Interaction subjects (generic table), documented as distinct from views.'
    },
    'packages/seed/src/example/entityTagAssignments.seed.ts': {
        allowed: [`array: ${T3}`],
        reason: 'Seed data for tag assignments, a different concept.'
    },
    'packages/service-core/src/services/entityView/entityView.range.ts': {
        allowed: [`array: ${LISTING3}`],
        reason: 'Owner listing stats cover the three listing verticals only.'
    },
    'packages/service-core/src/services/entityView/entityView.service.ts': {
        allowed: [`array: ${LISTING3}`],
        reason: 'Owner listing stats input (accommodation/venue/experience), not the views list.'
    },
    'apps/web/src/components/analytics/InternalEntryTracker.client.tsx': {
        allowed: [`union: ${LISTING4}`],
        reason: 'Internal-entry navigation subjects, a different concept.'
    },
    'apps/web/src/components/shared/favorite/FavoriteButton.client.tsx': {
        allowed: [`union: ${FAVORITE4}`],
        reason: 'Favoritable entity types, a different concept.'
    },
    'apps/web/src/lib/api/endpoints-protected.ts': {
        allowed: [`union: ${FAVORITE4}`],
        reason: 'Favoritable entity types, a different concept.'
    },
    'apps/web/src/lib/api/endpoints.ts': {
        allowed: [`union: ${FAVORITE4}`],
        reason: 'Favoritable entity types, a different concept.'
    },
    'apps/web/src/lib/pending-action.ts': {
        allowed: [`union: ${FAVORITE4}`],
        reason: 'Favoritable entity types, a different concept.'
    },
    'apps/web/src/store/favorites-store.ts': {
        allowed: [`union: ${FAVORITE4}`],
        reason: 'Favoritable entity types, a different concept.'
    },
    'packages/db/src/models/entity-favorite-activity/entity-favorite-activity.model.ts': {
        allowed: [`union: ${LISTING3}`],
        reason: 'Favorite-activity subjects (the three listing verticals), a different concept.'
    }
};

const MEMBER_RE = new RegExp(`(?:EntityTypeEnum\\.|['"])(${TRACKABLE_NAMES.join('|')})\\b`, 'g');
const UNION_RE = new RegExp(
    `['"](?:${TRACKABLE_NAMES.join('|')})['"](?:\\s*\\|\\s*['"](?:${TRACKABLE_NAMES.join('|')})['"])+`,
    'g'
);

const SKIPPED_DIRS = new Set(['node_' + 'modules', 'dist', 'build', '.turbo']);

function listSourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIPPED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            listSourceFiles(full, out);
        } else if (
            /\.(ts|tsx)$/.test(entry.name) &&
            !/\.(test|spec|guard\.test)\.tsx?$/.test(entry.name) &&
            !/\.d\.ts$/.test(entry.name)
        ) {
            out.push(full);
        }
    }
    return out;
}

function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Scans one file's text and returns every place it names 3+ trackable types. */
function findTrackableLists(source: string): string[] {
    const text = stripComments(source);
    const hits: string[] = [];
    for (const m of text.matchAll(/\[[^[\]]*\]/g)) {
        const names = new Set([...m[0].matchAll(MEMBER_RE)].map((x) => x[1]));
        if (names.size >= 3) hits.push(`array: ${[...names].sort().join(',')}`);
    }
    for (const m of text.matchAll(UNION_RE)) {
        const names = new Set([...m[0].matchAll(MEMBER_RE)].map((x) => x[1]));
        if (names.size >= 3) hits.push(`union: ${[...names].sort().join(',')}`);
    }
    return hits;
}

function scanRepo(): Map<string, string[]> {
    const roots: string[] = [];
    for (const group of ['apps', 'packages']) {
        const groupDir = path.join(REPO_ROOT, group);
        for (const pkg of readdirSync(groupDir, { withFileTypes: true })) {
            if (pkg.isDirectory()) roots.push(path.join(groupDir, pkg.name, 'src'));
        }
    }
    const found = new Map<string, string[]>();
    for (const root of roots) {
        let files: string[];
        try {
            files = listSourceFiles(root);
        } catch {
            continue;
        }
        for (const file of files) {
            const hits = findTrackableLists(readFileSync(file, 'utf8'));
            if (hits.length > 0) {
                found.set(path.relative(REPO_ROOT, file).split(path.sep).join('/'), hits);
            }
        }
    }
    return found;
}

describe('trackable entity types are declared only in the schema (HOS-1188)', () => {
    const found = scanRepo();

    it('should find the authoritative list in the schema file (scanner sanity)', () => {
        expect(found.has(SCHEMA_FILE)).toBe(true);
    });

    it('should keep TRACKABLE_NAMES equal to the schema list', async () => {
        const { TRACKABLE_ENTITY_TYPES } = await import(
            '../../../src/entities/entityView/entityView.schema.js'
        );
        expect([...TRACKABLE_NAMES].sort()).toEqual([...TRACKABLE_ENTITY_TYPES].sort());
    });

    it('should not declare a second list of trackable entity types outside the schema', () => {
        const offenders = [...found.entries()]
            .filter(([file]) => file !== SCHEMA_FILE)
            .flatMap(([file, hits]) =>
                hits
                    .filter((hit) => !EXCEPTIONS[file]?.allowed.includes(hit))
                    .map((hit) => `${file} -> ${hit}`)
            );
        expect(
            offenders,
            'Import TRACKABLE_ENTITY_TYPES / TrackableEntityType from @repo/schemas instead of re-declaring the list.'
        ).toEqual([]);
    });

    it('should not keep exceptions that no longer match anything', () => {
        const stale = Object.entries(EXCEPTIONS).flatMap(([file, { allowed }]) =>
            allowed
                .filter((hit) => !found.get(file)?.includes(hit))
                .map((hit) => `${file} -> ${hit}`)
        );
        expect(stale).toEqual([]);
    });

    it('should detect an array copy and a union copy (scanner self-test)', () => {
        const array = findTrackableLists(
            "const X = [EntityTypeEnum.ACCOMMODATION, EntityTypeEnum.POST, 'EVENT'];"
        );
        const union = findTrackableLists("type T = 'ACCOMMODATION' | 'POST' | 'EVENT';");
        const pair = findTrackableLists("type T = 'POST' | 'EVENT';");
        const commented = findTrackableLists("// ['ACCOMMODATION','POST','EVENT']\nconst a = 1;");
        expect(array).toHaveLength(1);
        expect(union).toHaveLength(1);
        expect(pair).toHaveLength(0);
        expect(commented).toHaveLength(0);
    });
});
