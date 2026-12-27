/**
 * @file plan-comparison-card-coverage.test.ts
 * @description P-024: a plan card lists every key its plan grants, so the comparison below it
 * must have a row for each of them. The granted keys are read from the two places a catalog
 * value can come from: the frozen baseline load (migration `0144`) and the grant lists in
 * `packages/seed/src/catalog/`. Nothing here states what a plan grants or what it costs.
 *
 * Blind spots: a key granted only by SQL literals inside a data-migration (for example
 * `ai_faq_draft`, migration 0168) or published from the admin panel is not seen.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    EXPERIENCE_GROUPS,
    type GroupConfig,
    VENUE_GROUPS
} from '@/components/billing/plan-comparison-rows';
import * as grants from '../../../../../packages/seed/src/catalog/next-version-entitlements';

type Vertical = 'venue' | 'experience';

interface Grant {
    readonly vertical: string;
    readonly slug: string;
    readonly key?: string;
    readonly entitlement?: { readonly key: string };
    readonly limit?: { readonly key: string };
}

/** Grant lists whose key lives in their migration, not in the entry. */
const IMPLIED_KEYS: Readonly<Record<string, string>> = {
    PRODUCTION_PLAN_AI_ASSISTANT_ACCESS_GRANTS: 'ai_assistant_access',
    PRODUCTION_PLAN_FEATURED_LISTING_GRANTS: 'featured_listing',
    PRODUCTION_PLAN_ADVANCED_STATS_GRANTS: 'view_advanced_stats',
    PRODUCTION_PLAN_VERIFICATION_BADGE_GRANTS: 'has_verification_badge',
    PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS: 'respond_reviews',
    PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_GRANTS: 'vip_only_promotions',
    PRODUCTION_PLAN_EXPERIENCE_VIP_ONLY_PROMOTIONS_GRANTS: 'vip_only_promotions'
};

/**
 * Granted keys no comparison lists yet, the hosts one included. Pending an owner call; any other
 * new key must get a row.
 */
const NOT_LISTED: ReadonlySet<string> = new Set([
    'ai_assistant_access',
    'whatsapp_assistant_access',
    'max_whatsapp_interactions_per_month',
    'manage_experience_private_galleries',
    'max_active_private_galleries'
]);

const SEED_SQL = readFileSync(
    resolve(
        __dirname,
        '../../../../../packages/db/src/migrations/0144_production_plan_catalog.sql'
    ),
    'utf8'
);

/** Keys the sellable plans of a vertical receive from the baseline load. */
function baselineKeys(vertical: Vertical): readonly string[] {
    const planIds = new Set(
        [
            ...SEED_SQL.matchAll(new RegExp(`\\('([0-9a-f-]+)', '${vertical}', '${vertical}-`, 'g'))
        ].map((match) => match[1])
    );
    const versionIds = new Set(
        [...SEED_SQL.matchAll(/\('([0-9a-f-]+)', '([0-9a-f-]+)', '[a-z]+', \d+, TRUE/g)]
            .filter((match) => planIds.has(match[2]))
            .map((match) => match[1])
    );
    return [...SEED_SQL.matchAll(/\('[0-9a-f-]+', '([0-9a-f-]+)', '([a-z_]+)', ([^,)]+)/g)]
        .filter((match) => versionIds.has(match[1]) && match[3] !== '0')
        .map((match) => match[2] as string);
}

/** Keys the grant lists add to the sellable plans of a vertical. */
function grantedKeys(vertical: Vertical): readonly string[] {
    const removedTourist = new Set<string>([
        ...grants.OWNER_PLAN_REMOVED_TOURIST_ENTITLEMENT_KEYS,
        ...grants.OWNER_PLAN_REMOVED_TOURIST_LIMIT_KEYS
    ]);
    const fromLists = Object.entries(grants).flatMap(([name, list]) => {
        if (!Array.isArray(list) || name.includes('REMOVALS')) return [];
        return (list as readonly (Grant | string)[])
            .filter((entry): entry is Grant => typeof entry !== 'string')
            .filter((entry) => entry.vertical === vertical && entry.slug.startsWith(`${vertical}-`))
            .flatMap((entry) => {
                const keys = [entry.key, entry.entitlement?.key, entry.limit?.key].filter(
                    (key): key is string => key !== undefined
                );
                if (keys.length > 0) return keys;
                const implied = IMPLIED_KEYS[name];
                if (!implied) throw new Error(`Grant list without a known key: ${name}`);
                return [implied];
            });
    });
    return [...new Set([...baselineKeys(vertical), ...fromLists])].filter(
        (key) => !removedTourist.has(key)
    );
}

/** Keys a comparison shows outside the inherited Tourist VIP group. */
function shownKeys(groups: readonly GroupConfig[]): ReadonlySet<string> {
    return new Set(
        groups
            .filter((group) => !group.resolvesAgainstTouristVip)
            .flatMap((group) => group.rows)
            .flatMap((row) => (row.cell.kind === 'all-no' ? [] : [row.cell.key as string]))
    );
}

/** A metered entitlement is shown by the row of its monthly cap. */
function isShown(key: string, shown: ReadonlySet<string>, vertical: Vertical): boolean {
    return (
        shown.has(key) ||
        shown.has(`max_${key}_per_month`) ||
        shown.has(`max_${key}_${vertical}_per_month`)
    );
}

describe.each([
    ['venue', VENUE_GROUPS],
    ['experience', EXPERIENCE_GROUPS]
] as const)('%s comparison covers what the plan cards announce (P-024)', (vertical, groups) => {
    it('has a row for every key its plans grant', () => {
        const keys = grantedKeys(vertical);
        // Premise: both sources were actually read.
        expect(keys).toContain(`publish_${vertical}`);
        expect(keys).toContain(`max_photos_per_${vertical}`);

        const shown = shownKeys(groups);
        const missing = keys.filter(
            (key) => !NOT_LISTED.has(key) && !isShown(key, shown, vertical)
        );
        expect(missing).toEqual([]);
    });

    it('shows the inherited Tourist VIP group', () => {
        expect(groups.some((group) => group.resolvesAgainstTouristVip)).toBe(true);
    });
});
