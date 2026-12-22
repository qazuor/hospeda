/**
 * @file plan-comparison-catalog-rows.test.ts
 * @description HOS-1865 (6.5, AC:6:9). The venue/experience plan comparison
 * rows are generated from the section catalog (`LISTING_SECTIONS`) and marked
 * with the business line that owns each section. These tests pin the catalog as
 * the source of truth, the `menuUrl` link promise (DEC-FAC-062) and the
 * business-line mark.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import billingEn from '@repo/i18n/locales/en/billing.json';
import venueEn from '@repo/i18n/locales/en/venue.json';
import billingEs from '@repo/i18n/locales/es/billing.json';
import venueEs from '@repo/i18n/locales/es/venue.json';
import billingPt from '@repo/i18n/locales/pt/billing.json';
import venuePt from '@repo/i18n/locales/pt/venue.json';
import { EntitlementKeyEnum, LISTING_SECTIONS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { COMPARISON_ROW_ICONS } from '@/components/billing/comparison-row-icons';
import {
    buildCatalogComparisonGroup,
    getLineMarkText
} from '@/components/billing/plan-comparison-catalog-rows';
import { resolveCell } from '@/components/billing/plan-comparison-rows';
import {
    getComparisonGroups,
    getVisibleRows
} from '@/components/billing/plan-comparison-table.helpers';
import {
    PRODUCTION_PLAN_CATALOG,
    PRODUCTION_PLAN_VIDEO_LINK_GRANTS
} from '../../../../../scripts/production-catalog/catalog.js';

const venueGroup = buildCatalogComparisonGroup({ vertical: 'venue' });
const experienceGroup = buildCatalogComparisonGroup({ vertical: 'experience' });
const generatedRows = [...venueGroup.rows, ...experienceGroup.rows];

const LOCALES = {
    es: { billing: billingEs, venue: venueEs },
    en: { billing: billingEn, venue: venueEn },
    pt: { billing: billingPt, venue: venuePt }
} as const;
type Locale = keyof typeof LOCALES;

function entitlementKeys(
    rows: readonly { readonly cell: { readonly kind: string; readonly key?: string } }[]
) {
    return rows.filter((row) => row.cell.kind === 'entitlement').map((row) => row.cell.key);
}

function findRow<T extends { readonly id: string }>(rows: readonly T[], id: string): T {
    const row = rows.find((candidate) => candidate.id === id);
    if (!row) throw new Error(`Row not found: ${id}`);
    return row;
}

describe('TEST:6.5:1 — the catalog is the source of truth', () => {
    it('generates the venue rows from the catalog entitlement keys in catalog order', () => {
        expect(entitlementKeys(venueGroup.rows)).toEqual([
            // HOS-2729: `basicInfo.richDescription` is the first trait of the catalog.
            EntitlementKeyEnum.CAN_USE_RICH_DESCRIPTION,
            // HOS-3048: `basicInfo.verification` follows it (has_verification_badge).
            EntitlementKeyEnum.HAS_VERIFICATION_BADGE,
            EntitlementKeyEnum.CAN_EMBED_VIDEO,
            EntitlementKeyEnum.MANAGE_VENUE_MENU,
            EntitlementKeyEnum.MENU_ITEM_PHOTOS,
            EntitlementKeyEnum.MULTILINGUAL_VENUE_MENU,
            EntitlementKeyEnum.MENU_QR_SCAN_METRICS,
            EntitlementKeyEnum.MANAGE_VENUE_DAILY_SPECIAL,
            EntitlementKeyEnum.MANAGE_VENUE_EVENTS,
            // HOS-2264: the `recurrence` trait of the events section.
            EntitlementKeyEnum.VENUE_EVENT_RECURRENCE,
            // HOS-2262: the promotions section stopped being `unreleased`.
            EntitlementKeyEnum.CREATE_PROMOTIONS,
            // HOS-2274 / HOS-2262: the nightlife-only guest list section closes the catalog.
            EntitlementKeyEnum.VENUE_GUEST_LIST,
            // HOS-2275 / HOS-2262: the reservations section follows it.
            EntitlementKeyEnum.VENUE_RESERVATIONS,
            // HOS-2277 / HOS-2278: the group and birthday section (one key) closes the catalog.
            EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS
        ]);
        // `qr` and `qrMetrics` share one entitlement: it must appear once.
        expect(
            entitlementKeys(venueGroup.rows).filter(
                (key) => key === EntitlementKeyEnum.MENU_QR_SCAN_METRICS
            )
        ).toHaveLength(1);
    });

    it('generates the experience rows from the catalog entitlement keys', () => {
        // HOS-3039: the `media.videos` trait (can_embed_video) is now part of the
        // experience catalog, so it generates a row after the meeting-point one.
        expect(entitlementKeys(experienceGroup.rows)).toEqual([
            EntitlementKeyEnum.CAN_USE_RICH_DESCRIPTION,
            EntitlementKeyEnum.HAS_VERIFICATION_BADGE,
            EntitlementKeyEnum.MANAGE_EXPERIENCE_DIRECTIONS,
            EntitlementKeyEnum.CAN_EMBED_VIDEO,
            // HOS-2262: the promotions section follows the contact one.
            EntitlementKeyEnum.CREATE_PROMOTIONS,
            // HOS-1040: the `departures` section carries manage_experience_departures.
            EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES
        ]);
    });

    it('honours an injected catalog and produces no other rows', () => {
        const injected = [
            {
                id: 'fakeSection',
                entitlementKey: EntitlementKeyEnum.VIEW_ADVANCED_STATS,
                traits: [{ id: 'fakeTrait', entitlementKey: EntitlementKeyEnum.FEATURED_LISTING }]
            }
        ];

        const group = buildCatalogComparisonGroup({ vertical: 'venue', sections: injected });

        expect(entitlementKeys(group.rows)).toEqual([
            EntitlementKeyEnum.VIEW_ADVANCED_STATS,
            EntitlementKeyEnum.FEATURED_LISTING
        ]);
        expect(group.rows).toHaveLength(2);
    });
});

describe('HOS-3065 — the published catalog includes video links on every tier', () => {
    it.each([
        { vertical: 'venue', rowId: 'venueVideos' },
        { vertical: 'experience', rowId: 'experienceVideos' }
    ] as const)('shows the video row as included on all $vertical plans', ({ vertical, rowId }) => {
        const plans = PRODUCTION_PLAN_CATALOG.filter(
            (plan) => plan.vertical === vertical && plan.version.sellable
        ).map(({ slug, version }) => ({
            slug,
            limits: {},
            entitlements: [
                ...version.entitlements.map(({ key }) => key),
                ...PRODUCTION_PLAN_VIDEO_LINK_GRANTS.filter(
                    (grant) => grant.vertical === vertical && grant.slug === slug
                ).map(({ key }) => key)
            ]
        }));
        const groups = getComparisonGroups(vertical);
        const rows = groups.flatMap((group) => group.rows);

        const videoRow = findRow(getVisibleRows({ rows, plans }), rowId);

        expect(plans.map(({ slug }) => slug).sort()).toEqual([
            `${vertical}-basico`,
            `${vertical}-premium`,
            `${vertical}-pro`
        ]);
        expect(plans.map((plan) => resolveCell({ cell: videoRow.cell, plan }))).toEqual([
            'yes',
            'yes',
            'yes'
        ]);
    });
});

describe('TEST:6.5:2 — the menu row promises the external link (DEC-FAC-062)', () => {
    const menuRow = findRow(venueGroup.rows, 'venueMenu');

    it('uses MANAGE_VENUE_MENU and resolves from the plan entitlements', () => {
        expect(menuRow.cell).toEqual({
            kind: 'entitlement',
            key: EntitlementKeyEnum.MANAGE_VENUE_MENU,
            addonOffered: true
        });

        const without = { slug: 'venue-basic', limits: {}, entitlements: [] };
        const withKey = {
            slug: 'venue-pro',
            limits: {},
            entitlements: [EntitlementKeyEnum.MANAGE_VENUE_MENU]
        };
        expect(resolveCell({ cell: menuRow.cell, plan: without })).toBe('no');
        expect(resolveCell({ cell: menuRow.cell, plan: withKey })).toBe('yes');
    });

    it('keeps menuUrl declared by the catalog menu section', () => {
        const menu = LISTING_SECTIONS.venue.find((section) => section.id === 'menu');
        expect(menu?.fields).toContain('menuUrl');
    });

    it('mentions the link in the row label, description and entitlement copy in every locale', () => {
        const linkWord: Record<Locale, RegExp> = {
            es: /enlace/i,
            en: /link/i,
            pt: /link/i
        };

        for (const locale of ['es', 'en', 'pt'] as const) {
            const billing = LOCALES[locale].billing as unknown as {
                comparison: {
                    row: Record<string, string>;
                    rowDesc: Record<string, string>;
                };
                entitlement: Record<string, string>;
            };

            expect(billing.comparison.row.venueMenu, locale).toMatch(linkWord[locale]);
            expect(billing.comparison.rowDesc.venueMenu, locale).toMatch(linkWord[locale]);
            expect(billing.entitlement.manage_venue_menu, locale).toMatch(linkWord[locale]);
        }
    });
});

describe('TEST:6.5:3 — the business-line mark', () => {
    it('marks the menu and its traits with the owning line', () => {
        expect(findRow(venueGroup.rows, 'venueMenu').lineMarks?.map((mark) => mark.value)).toEqual([
            'food'
        ]);
        expect(
            findRow(venueGroup.rows, 'menuItemPhotos').lineMarks?.map((mark) => mark.value)
        ).toEqual(['food']);
    });

    it('leaves a row with no owning line unmarked', () => {
        expect(findRow(venueGroup.rows, 'venueEvents').lineMarks).toBeUndefined();
        expect(findRow(experienceGroup.rows, 'experienceDirections').lineMarks).toBeUndefined();
    });

    it('renders the mark through the single lineMark phrase key', () => {
        const called: string[] = [];
        const t = (key: string, fallback?: string, params?: Record<string, unknown>) => {
            called.push(key);
            if (key === 'billing.comparison.lineMark') return `mark:${params?.rubro}`;
            if (key.startsWith('venue.owner.businessLines.')) return 'rubro-label';
            return fallback ?? key;
        };

        const text = getLineMarkText({
            lineMarks: findRow(venueGroup.rows, 'venueMenu').lineMarks ?? [],
            t
        });

        expect(text).toBe('mark:rubro-label');
        expect(called).toContain('billing.comparison.lineMark');
    });
});

describe('TEST:6.5:4 — every generated row is renderable', () => {
    for (const locale of ['es', 'en', 'pt'] as const) {
        it(`has label, description, icon, entitlement copy and business-line name in ${locale}`, () => {
            const { billing, venue } = LOCALES[locale] as unknown as {
                billing: {
                    comparison: {
                        row: Record<string, string>;
                        rowDesc: Record<string, string>;
                        lineMark: string;
                    };
                    entitlement: Record<string, string>;
                };
                venue: {
                    owner: { businessLines: Record<string, { label: string }> };
                };
            };

            for (const row of generatedRows) {
                const labelId = row.labelKey.replace('billing.comparison.row.', '');
                expect(billing.comparison.row[labelId], `${locale}:${row.id}`).toBeTypeOf('string');
                expect(billing.comparison.rowDesc[row.id], `${locale}:${row.id}`).toBeTypeOf(
                    'string'
                );
                expect(
                    row.icon ?? COMPARISON_ROW_ICONS[row.id],
                    `${locale}:${row.id} icon`
                ).toBeTruthy();
                if (row.cell.kind === 'entitlement') {
                    expect(
                        billing.entitlement[row.cell.key],
                        `${locale}:${row.cell.key}`
                    ).toBeTypeOf('string');
                }
                for (const mark of row.lineMarks ?? []) {
                    expect(
                        venue.owner.businessLines[mark.value]?.label,
                        `${locale}:${mark.value}`
                    ).toBeTypeOf('string');
                }
            }

            expect(billing.comparison.lineMark).toBeTypeOf('string');
        });
    }
});

describe('TEST:6.5:5 — nothing generated stays hand-written', () => {
    const read = (relativePath: string) => readFileSync(resolve(__dirname, relativePath), 'utf8');
    const rowsSource = read('../../../src/components/billing/plan-comparison-rows.ts');
    const generatedSource = read('../../../src/components/billing/plan-comparison-catalog-rows.ts');
    const tableSource = read('../../../src/components/billing/PlanComparisonTable.astro');

    it('removed the catalog-owned entitlement keys from the curated rows', () => {
        for (const key of [
            'MANAGE_VENUE_MENU',
            'MANAGE_VENUE_DAILY_SPECIAL',
            'MANAGE_VENUE_EVENTS',
            'MENU_ITEM_PHOTOS',
            'MULTILINGUAL_VENUE_MENU',
            'MENU_QR_SCAN_METRICS',
            'MANAGE_EXPERIENCE_DIRECTIONS'
        ]) {
            expect(rowsSource, key).not.toContain(key);
        }
    });

    it('never imports the business-line catalog or hardcodes a catalog value in the web generator', () => {
        for (const source of [generatedSource, tableSource]) {
            expect(source).not.toMatch(/import\s*\{[^}]*\bBUSINESS_LINES\b/);
            expect(source).not.toMatch(/import\s*\{[^}]*\bBUSINESS_LINE_RULES\b/);
            expect(source).not.toMatch(/\b(food|nightlife)\b/);
        }
    });
});

describe('TEST:6.5:6 — the venue table still renders', () => {
    it('includes the generated group in the venue comparison', () => {
        const groups = getComparisonGroups('venue');
        const ids = groups.map((group) => group.id);
        expect(ids).toContain('catalogSections');
        expect(groups.flatMap((group) => group.rows).map((row) => row.id)).toContain('venueMenu');
    });
});

describe('HOS-2271 venue promotions plans row (HOS-2262)', () => {
    it('shows the promotions row only once a loaded plan grants create_promotions', () => {
        const promotions = LISTING_SECTIONS.venue.find((section) => section.id === 'promotions');
        const row = findRow(venueGroup.rows, 'listingPromotions');
        const plan = (entitlements: string[]) =>
            ({ entitlements, limits: {} }) as unknown as Parameters<
                typeof getVisibleRows
            >[0]['plans'][number];

        expect(promotions?.entitlementKey).toBe(EntitlementKeyEnum.CREATE_PROMOTIONS);
        expect(row.cell).toEqual({
            kind: 'entitlement',
            key: EntitlementKeyEnum.CREATE_PROMOTIONS,
            addonOffered: true
        });
        expect(row.hideUntilGranted).toBe(true);
        expect(getVisibleRows({ rows: [row], plans: [plan([])] })).toHaveLength(0);
        expect(
            getVisibleRows({ rows: [row], plans: [plan([EntitlementKeyEnum.CREATE_PROMOTIONS])] })
        ).toHaveLength(1);
    });
});

describe('HOS-2271 venue promotions plan safety', () => {
    it('keeps every venue plan without create_promotions while the plans row belongs to HOS-2262', () => {
        const granting = PRODUCTION_PLAN_CATALOG.filter(
            (plan) =>
                plan.vertical === 'venue' &&
                plan.version.entitlements.some((entry) => entry.key === 'create_promotions')
        ).map((plan) => plan.slug);

        expect(granting).toEqual([]);
    });
});

describe('HOS-2258 — the venue videos row stays hidden until a plan grants it', () => {
    const videosRow = findRow(venueGroup.rows, 'venueVideos');
    const plan = (entitlements: string[]) => ({
        id: 'p',
        vertical: 'venue',
        slug: 'venue-pro',
        name: 'Pro',
        description: '',
        category: 'owner',
        monthlyPriceArs: 0,
        annualPriceArs: null,
        hasTrial: false,
        trialDays: 0,
        sortOrder: 1,
        isActive: true,
        inheritsTouristVip: false,
        entitlements,
        limits: {}
    });

    it('is generated from the catalog trait and flagged hideUntilGranted', () => {
        expect(videosRow.cell).toEqual({
            kind: 'entitlement',
            key: EntitlementKeyEnum.CAN_EMBED_VIDEO,
            addonOffered: true
        });
        expect(videosRow.hideUntilGranted).toBe(true);
        expect(videosRow.status).toBe('available');
        expect(videosRow.icon).toBe(COMPARISON_ROW_ICONS.venueVideos);
    });

    it('is omitted while no plan column grants the key, as "no incluido" nor "próximamente"', () => {
        const visible = getVisibleRows({
            rows: venueGroup.rows,
            plans: [plan([]), plan([EntitlementKeyEnum.MANAGE_VENUE_MENU])] as never
        });

        expect(visible.map((row) => row.id)).not.toContain('venueVideos');
        expect(visible.map((row) => row.id)).toContain('venueMenu');
    });

    it('appears by itself once a plan grants the key', () => {
        const visible = getVisibleRows({
            rows: venueGroup.rows,
            plans: [plan([]), plan([EntitlementKeyEnum.CAN_EMBED_VIDEO])] as never
        });

        expect(visible.map((row) => row.id)).toContain('venueVideos');
    });

    it('never hides a row that does not carry the flag', () => {
        const visible = getVisibleRows({ rows: venueGroup.rows, plans: [plan([])] as never });

        expect(visible.map((row) => row.id)).toContain('venueMenu');
    });

    it('has a label and description in every locale', () => {
        for (const locale of ['es', 'en', 'pt'] as const) {
            const billing = LOCALES[locale].billing as unknown as {
                comparison: { row: Record<string, string>; rowDesc: Record<string, string> };
            };
            expect(billing.comparison.row.venueVideos, locale).toBeTruthy();
            expect(billing.comparison.rowDesc.venueVideos, locale).toBeTruthy();
        }
    });
});

describe('HOS-3039 — the experience videos row stays hidden until a plan grants it', () => {
    const videosRow = findRow(experienceGroup.rows, 'experienceVideos');
    const experiencePlan = (entitlements: string[]) =>
        ({
            id: 'p',
            vertical: 'experience',
            slug: 'experience-pro',
            entitlements,
            limits: {}
        }) as never;

    it('is flagged hideUntilGranted on the can_embed_video entitlement', () => {
        expect(videosRow.cell).toEqual({
            kind: 'entitlement',
            key: EntitlementKeyEnum.CAN_EMBED_VIDEO,
            addonOffered: true
        });
        expect(videosRow.hideUntilGranted).toBe(true);
        expect(videosRow.icon).toBe(COMPARISON_ROW_ICONS.experienceVideos);
    });

    it('is omitted while no plan grants it and appears once one does', () => {
        const hidden = getVisibleRows({
            rows: experienceGroup.rows,
            plans: [experiencePlan([])]
        });
        const shown = getVisibleRows({
            rows: experienceGroup.rows,
            plans: [experiencePlan([EntitlementKeyEnum.CAN_EMBED_VIDEO])]
        });

        expect(hidden.map((row) => row.id)).not.toContain('experienceVideos');
        expect(shown.map((row) => row.id)).toContain('experienceVideos');
    });
});

describe('HOS-2729 — the formatted description row of venue and experience', () => {
    it.each([
        ['venue', venueGroup],
        ['experience', experienceGroup]
    ] as const)('%s generates the richDescription row from the catalog, with the shared copy', (_vertical, group) => {
        // Arrange
        const row = findRow(group.rows, 'richDescription');

        // Assert
        expect(row.cell).toEqual({
            kind: 'entitlement',
            key: EntitlementKeyEnum.CAN_USE_RICH_DESCRIPTION,
            addonOffered: true
        });
        expect(row.labelKey).toBe('billing.comparison.row.richDescription');
        expect(row.status).toBe('available');
    });

    it('shows Basico «no incluido» and Pro/Premium «incluido» from each plan own entitlements', () => {
        const row = findRow(venueGroup.rows, 'richDescription');
        const plan = (entitlements: readonly string[]) => ({
            slug: 'x',
            limits: {},
            entitlements
        });

        expect(
            [plan([]), plan(['can_use_rich_description']), plan(['can_use_rich_description'])].map(
                (item) => resolveCell({ cell: row.cell, plan: item })
            )
        ).toEqual(['no', 'yes', 'yes']);
    });
});
