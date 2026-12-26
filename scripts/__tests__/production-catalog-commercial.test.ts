import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOG_KEY_DEFINITIONS } from '../../packages/schemas/src/catalog/key-catalog.js';
import { run } from '../check-catalog-sql.js';
import { renderInsert } from '../generate-catalog-sql.js';
import { catalogId, PRODUCTION_PLAN_CATALOG } from '../production-catalog/catalog.js';
import {
    PRODUCTION_ADDON_CATALOG,
    PRODUCTION_PLAN_PRICES
} from '../production-catalog/commercial-catalog.js';
import {
    buildAddonLoads,
    buildBillingOptionLoad,
    buildCommercialCatalogLoads
} from '../production-catalog/commercial-loads.js';

const MIGRATIONS = resolve('packages/db/src/migrations');
const MIGRATION_0176 = '0176_production_catalog_prices_addons.sql';
const MIGRATION_0315 = '0315_hos2738_addon_catalog_batch.sql';

/**
 * The owner's live production prices (2026-10-20), ARS minor units, written by
 * hand so the test does not agree with the data file by construction.
 */
const EXPECTED_PRICES: Readonly<Record<string, readonly [number, number]>> = {
    'accommodation:owner-basico': [1_800_000, 18_000_000],
    'accommodation:owner-pro': [3_500_000, 35_000_000],
    'accommodation:owner-premium': [6_500_000, 65_000_000],
    'venue:venue-basico': [3_000_000, 30_000_000],
    'venue:venue-pro': [6_500_000, 65_000_000],
    'venue:venue-premium': [8_000_000, 80_000_000],
    'experience:experience-basico': [1_500_000, 15_000_000],
    'experience:experience-pro': [3_500_000, 35_000_000],
    'experience:experience-premium': [5_000_000, 50_000_000],
    'tourist:tourist-vip': [1_500_000, 15_000_000],
    'partner:partner-silver': [1_500_000, 15_000_000],
    'partner:partner-gold': [3_000_000, 30_000_000]
};

const directories: string[] = [];
afterEach(() => {
    for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Copies the real migrations into a temp dir, minus the files named. */
function migrationsWithout({ omit }: { readonly omit: readonly string[] }): string {
    const dir = mkdtempSync(join(tmpdir(), 'g18-commercial-'));
    directories.push(dir);
    for (const name of readdirSync(MIGRATIONS)) {
        if (name.endsWith('.sql') && !omit.includes(name)) {
            copyFileSync(join(MIGRATIONS, name), join(dir, name));
        }
    }
    return dir;
}

/** Add-ons published by migrations after 0176 (the photo packs of the other verticals, then HOS-2738 and its batch). */
const LATER_ADDON_SLUGS: ReadonlySet<string> = new Set([
    'extra-photos-venue-20',
    'extra-photos-experience-20',
    'extra-accommodations-1',
    'extra-experiences-2',
    'extra-experiences-10',
    'extra-photos-50',
    'extra-photos-venue-50',
    'extra-photos-experience-50',
    'extra-venue-events-5',
    'extra-guest-list-100',
    'featured-event-venue-7d',
    'extra-venue-promotions-3',
    'venue-menu-translations',
    'experience-certificates',
    'experience-departures',
    'extra-experience-departures-5',
    'solo-vip',
    'whatsapp-assistant-access',
    'extra-whatsapp-interactions-150'
]);

describe('production catalog prices (billing_option)', () => {
    it('every sellable plan has a monthly and an annual option at the live price', () => {
        // Arrange
        const load = buildCommercialCatalogLoads().billing_option;
        const sellable = PRODUCTION_PLAN_CATALOG.filter((plan) => plan.role === null);

        // Act
        const bySellablePlan = sellable.map((plan) => {
            const versionId = planVersionId({ vertical: plan.vertical, slug: plan.slug });
            const options = load.rows
                .filter((row) => row[1] === versionId)
                .map((row) => `${row[2]}=${row[3]} ${row[4]}`);
            return { key: `${plan.vertical}:${plan.slug}`, options };
        });

        // Assert
        expect(sellable).toHaveLength(12);
        expect(Object.keys(EXPECTED_PRICES)).toHaveLength(12);
        expect(load.rows).toHaveLength(24);
        for (const { key, options } of bySellablePlan) {
            const [monthly, annual] = EXPECTED_PRICES[key] ?? [];
            expect(options, key).toEqual([`monthly=${monthly} ARS`, `annual=${annual} ARS`]);
        }
    });

    it('no role plan (trial, pre-trial, floor) is priced', () => {
        const roleVersionIds = new Set(
            PRODUCTION_PLAN_CATALOG.filter((plan) => plan.role !== null).map((plan) =>
                planVersionId({ vertical: plan.vertical, slug: plan.slug })
            )
        );
        expect(roleVersionIds.size).toBe(15);
        expect(
            buildBillingOptionLoad().rows.filter((row) => roleVersionIds.has(row[1] as string))
        ).toEqual([]);
    });

    it('refuses a sellable plan without a price, and a price for a role plan', () => {
        expect(() => buildBillingOptionLoad({ prices: PRODUCTION_PLAN_PRICES.slice(1) })).toThrow(
            'Sellable plans without a price: accommodation:owner-basico.'
        );
        expect(() =>
            buildBillingOptionLoad({
                prices: [
                    ...PRODUCTION_PLAN_PRICES,
                    { vertical: 'accommodation', slug: 'floor', amounts: { monthly: 1, annual: 1 } }
                ]
            })
        ).toThrow('Price for accommodation:floor names no sellable catalog plan.');
    });
});

describe('production catalog add-ons', () => {
    it('loads thirty-six add-ons, thirty-five of them sellable, and leaves the properties pack out', () => {
        const [addon, version, entitlement, limit, product] = buildAddonLoads();
        expect(addon.rows.map((row) => row[1])).toEqual([
            'extra-accommodations-5',
            'extra-accommodations-1',
            'extra-photos-20',
            'extra-photos-venue-20',
            'extra-photos-experience-20',
            'extra-venues-1',
            'extra-experiences-1',
            'extra-experiences-2',
            'extra-experiences-10',
            'extra-photos-50',
            'extra-photos-venue-50',
            'extra-photos-experience-50',
            'extra-venue-events-5',
            'extra-guest-list-100',
            'featured-event-venue-7d',
            'extra-venue-promotions-3',
            'venue-menu-translations',
            'experience-certificates',
            'experience-departures',
            'solo-vip',
            'extra-experience-departures-5',
            'visibility-boost-7d',
            'visibility-boost-30d',
            'visibility-boost-venue-7d',
            'visibility-boost-venue-30d',
            'visibility-boost-experience-7d',
            'visibility-boost-experience-30d',
            'whatsapp-assistant',
            'whatsapp-assistant-access',
            'extra-whatsapp-interactions-150',
            'accommodation-video-upload',
            'venue-video-upload',
            'experience-video-upload',
            'advanced-stats-accommodation',
            'advanced-stats-venue',
            'advanced-stats-experience'
        ]);
        expect(addon.rows.some((row) => row[1] === 'extra-properties-5')).toBe(false);
        expect(version.rows).toHaveLength(36);
        expect(entitlement.rows.map((row) => row[2])).toEqual([
            'featured_event',
            'multilingual_venue_menu',
            'issue_experience_certificate',
            'manage_experience_departures',
            'vip_only_promotions',
            'featured_listing',
            'featured_listing',
            'featured_listing',
            'featured_listing',
            'featured_listing',
            'featured_listing',
            'whatsapp_assistant_access',
            'whatsapp_assistant_access',
            'can_upload_accommodation_video',
            'can_upload_venue_video',
            'can_upload_experience_video',
            'view_advanced_stats',
            'view_advanced_stats',
            'view_advanced_stats'
        ]);
        expect(limit.rows.map((row) => `${row[2]}+${row[3]}`)).toEqual([
            'max_accommodations+5',
            'max_accommodations+1',
            'max_photos_per_accommodation+20',
            'max_photos_per_venue+20',
            'max_photos_per_experience+20',
            'max_venues+1',
            'max_experiences+1',
            'max_experiences+2',
            'max_experiences+10',
            'max_photos_per_accommodation+50',
            'max_photos_per_venue+50',
            'max_photos_per_experience+50',
            'max_venue_active_events+5',
            'max_venue_guest_list_size+100',
            'max_active_promotions+3',
            'max_experience_departures+5',
            'max_experience_departures+5',
            'max_whatsapp_interactions_per_month+300',
            'max_whatsapp_interactions_per_month+150',
            'max_whatsapp_interactions_per_month+150'
        ]);
        // Two re-priced add-ons list their retired product first (HOS-2742): 35 sellable + 2 retired.
        expect(product.rows.map((row) => `${row[3]} ${row[5]} ${row[6]} ${row[7]}`)).toEqual([
            '1300000 PERIODICO monthly {accommodation}',
            '3000000 PERIODICO monthly {accommodation}',
            '800000 PERIODICO monthly {accommodation}',
            '500000 PERIODICO monthly {accommodation}',
            '500000 PERIODICO monthly {venue}',
            '500000 PERIODICO monthly {experience}',
            '1500000 PERIODICO monthly {venue}',
            '1500000 PERIODICO monthly {experience}',
            '800000 PERIODICO monthly {experience}',
            '1400000 PERIODICO monthly {experience}',
            '5000000 PERIODICO monthly {experience}',
            '1000000 PERIODICO monthly {accommodation}',
            '1000000 PERIODICO monthly {venue}',
            '1000000 PERIODICO monthly {experience}',
            '500000 PERIODICO monthly {venue}',
            '700000 PERIODICO monthly {venue}',
            '300000 UNA_VEZ null {venue}',
            '700000 PERIODICO monthly {venue}',
            '900000 PERIODICO monthly {venue}',
            '700000 PERIODICO monthly {experience}',
            '700000 PERIODICO monthly {experience}',
            '700000 PERIODICO monthly {accommodation,venue,experience}',
            '700000 PERIODICO monthly {experience}',
            '500000 UNA_VEZ null {accommodation}',
            '1500000 UNA_VEZ null {accommodation}',
            '500000 UNA_VEZ null {venue}',
            '1500000 UNA_VEZ null {venue}',
            '500000 UNA_VEZ null {experience}',
            '1500000 UNA_VEZ null {experience}',
            '900000 PERIODICO monthly {accommodation,venue,experience}',
            '500000 PERIODICO monthly {accommodation,venue,experience}',
            '700000 PERIODICO monthly {accommodation}',
            '700000 PERIODICO monthly {venue}',
            '700000 PERIODICO monthly {experience}',
            '800000 PERIODICO monthly {accommodation}',
            '800000 PERIODICO monthly {venue}',
            '800000 PERIODICO monthly {experience}'
        ]);
    });

    it('ships the WhatsApp assistant add-on user-scoped and without a product (not sellable until priced)', () => {
        const slug = 'whatsapp-assistant';
        const definition = PRODUCTION_ADDON_CATALOG.find((addon) => addon.slug === slug);
        const [addon, version, , , product] = buildAddonLoads();

        expect(definition?.version).toEqual({
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'USER',
            entitlements: ['whatsapp_assistant_access'],
            limits: [{ key: 'max_whatsapp_interactions_per_month', value: 300 }]
        });
        expect(definition?.product).toBeNull();
        expect(addon.rows.some((row) => row[1] === slug)).toBe(true);
        expect(version.rows.some((row) => row[4] === 'USER')).toBe(true);
        const addonId = addon.rows.find((row) => row[1] === slug)?.[0];
        expect(product.rows.some((row) => row[1] === addonId)).toBe(false);
    });

    it.each(['venue', 'experience'])('makes the %s photo pack subscription-scoped', (vertical) => {
        const pack = PRODUCTION_ADDON_CATALOG.find(
            ({ slug }) => slug === `extra-photos-${vertical}-20`
        );

        expect(pack?.version).toEqual({
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'VERTICAL_SUBSCRIPTION',
            entitlements: [],
            limits: [{ key: `max_photos_per_${vertical}`, value: 20 }]
        });
        expect(pack?.product).toEqual({
            price: 500_000,
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: [vertical]
        });
    });

    it.each([
        'accommodation',
        'venue',
        'experience'
    ])('sells the %s advanced-statistics add-on monthly over every listing of the vertical (HOS-2938)', (vertical) => {
        // Arrange
        const definition = PRODUCTION_ADDON_CATALOG.find(
            ({ slug }) => slug === `advanced-stats-${vertical}`
        );

        // Assert
        expect(definition?.version).toEqual({
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'VERTICAL_SUBSCRIPTION',
            entitlements: ['view_advanced_stats'],
            limits: []
        });
        expect(definition?.product).toEqual({
            price: 800_000,
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: [vertical]
        });
    });

    it('sells the own-video upload add-on for ARS 7.000 a month, listing-scoped (HOS-2957)', () => {
        const [addon, version, , , product] = buildAddonLoads();
        const definition = PRODUCTION_ADDON_CATALOG.find(
            ({ slug }) => slug === 'accommodation-video-upload'
        );
        const addonId = addon.rows.find((row) => row[1] === 'accommodation-video-upload')?.[0];

        expect(definition?.product).toEqual({
            price: 700_000,
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: ['accommodation']
        });
        expect(definition?.version.scopeType).toBe('LISTING');
        expect(product.rows.filter((row) => row[1] === addonId)).toHaveLength(1);
        expect(version.rows.some((row) => row[1] === addonId)).toBe(true);
    });

    it.each([
        'venue',
        'experience'
    ])('ships the %s own-video upload add-on listing-scoped and sells it for ARS 7.000 a month (HOS-3066, HOS-3120)', (vertical) => {
        // Arrange
        const slug = `${vertical}-video-upload`;
        const [addon, version, entitlement, , product] = buildAddonLoads();
        const definition = PRODUCTION_ADDON_CATALOG.find((candidate) => candidate.slug === slug);
        const addonId = addon.rows.find((row) => row[1] === slug)?.[0];
        const versionId = version.rows.find((row) => row[1] === addonId)?.[0];

        // Assert
        expect(definition?.version).toEqual({
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'LISTING',
            entitlements: [`can_upload_${vertical}_video`],
            limits: []
        });
        // Same price, cycle and scope as accommodation (HOS-2957); one product row, own vertical.
        expect(definition?.product).toEqual({
            price: 700_000,
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: [vertical]
        });
        expect(product.rows.filter((row) => row[1] === addonId)).toHaveLength(1);
        expect(entitlement.rows.filter((row) => row[1] === versionId).map((row) => row[2])).toEqual(
            [`can_upload_${vertical}_video`]
        );
    });

    it('a periodic product never sells a fixed-days version (extras 046)', () => {
        const [, version, , , product] = buildAddonLoads();
        const validity = new Map(version.rows.map((row) => [row[0], row[2]]));
        for (const row of product.rows) {
            if (row[5] === 'PERIODICO')
                expect(validity.get(row[2])).toBe('WHILE_SUBSCRIPTION_ALIVE');
            else expect(validity.get(row[2])).toBe('FIXED_DAYS');
        }
    });
});

describe('HOS-2738 add-on batch (Ola 3)', () => {
    const find = (slug: string) => PRODUCTION_ADDON_CATALOG.find((addon) => addon.slug === slug);

    it.each([
        ['extra-accommodations-1', 'accommodation', 'max_accommodations', 1, 800_000],
        ['extra-experiences-2', 'experience', 'max_experiences', 2, 1_400_000],
        ['extra-experiences-10', 'experience', 'max_experiences', 10, 5_000_000],
        ['extra-photos-50', 'accommodation', 'max_photos_per_accommodation', 50, 1_000_000],
        ['extra-photos-venue-50', 'venue', 'max_photos_per_venue', 50, 1_000_000],
        ['extra-photos-experience-50', 'experience', 'max_photos_per_experience', 50, 1_000_000],
        ['extra-venue-events-5', 'venue', 'max_venue_active_events', 5, 500_000],
        ['extra-guest-list-100', 'venue', 'max_venue_guest_list_size', 100, 700_000],
        ['extra-venue-promotions-3', 'venue', 'max_active_promotions', 3, 700_000],
        ['extra-experience-departures-5', 'experience', 'max_experience_departures', 5, 700_000]
    ] as const)('%s raises %s limit %s in its own vertical only', (slug, vertical, key, value, price) => {
        // Arrange
        const definition = find(slug);

        // Assert
        expect(definition?.version).toEqual({
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'VERTICAL_SUBSCRIPTION',
            entitlements: [],
            limits: [{ key, value }]
        });
        expect(definition?.product).toEqual({
            price,
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: [vertical]
        });
    });

    it('sells the featured-event boost once, for 7 days, to venues, without featuring the listing (HOS-2288)', () => {
        // Arrange
        const definition = find('featured-event-venue-7d');

        // Assert
        expect(definition?.version).toEqual({
            validity: 'FIXED_DAYS',
            validityDays: 7,
            scopeType: 'LISTING',
            entitlements: ['featured_event'],
            limits: []
        });
        expect(definition?.product).toEqual({
            price: 300_000,
            chargeKind: 'UNA_VEZ',
            cycle: null,
            compatibleVerticals: ['venue']
        });
        expect(definition?.description).not.toMatch(/\b(plan|add-on)\b/i);
    });

    it.each([
        ['venue-menu-translations', 'venue', ['multilingual_venue_menu'], [], 900_000],
        ['experience-certificates', 'experience', ['issue_experience_certificate'], [], 700_000],
        [
            'experience-departures',
            'experience',
            ['manage_experience_departures'],
            [{ key: 'max_experience_departures', value: 5 }],
            700_000
        ]
    ] as const)('%s grants its keys and nothing else', (slug, vertical, entitlements, limits, price) => {
        const definition = find(slug);

        expect(definition?.version.entitlements).toEqual(entitlements);
        expect(definition?.version.limits).toEqual(limits);
        expect(definition?.product?.price).toBe(price);
        expect(definition?.product?.compatibleVerticals).toEqual([vertical]);
    });

    it('solo-vip grants vip_only_promotions at ARS 7.000 / month in the three verticals (HOS-2706)', () => {
        // Arrange / Act
        const definition = find('solo-vip');

        // Assert
        expect(definition?.version.entitlements).toEqual(['vip_only_promotions']);
        expect(definition?.version.limits).toEqual([]);
        expect(definition?.version.scopeType).toBe('VERTICAL_SUBSCRIPTION');
        expect(definition?.product?.price).toBe(700_000);
        expect(definition?.product?.chargeKind).toBe('PERIODICO');
        expect(definition?.product?.compatibleVerticals).toEqual([
            'accommodation',
            'venue',
            'experience'
        ]);
    });

    it('re-prices +5 accommodations and +1 experience on the same version and retires the first product (HOS-2742)', () => {
        // Arrange
        const [addon, version, , , product] = buildAddonLoads();
        const cases = [
            { slug: 'extra-accommodations-5', oldPrice: 1_300_000, newPrice: 3_000_000 },
            { slug: 'extra-experiences-1', oldPrice: 1_500_000, newPrice: 800_000 }
        ] as const;

        for (const { slug, oldPrice, newPrice } of cases) {
            // Act
            const addonId = addon.rows.find((row) => row[1] === slug)?.[0];
            const rows = product.rows.filter((row) => row[1] === addonId);

            // Assert: two products, one version (the version is never edited), old one first.
            expect(
                rows.map((row) => row[3]),
                slug
            ).toEqual([oldPrice, newPrice]);
            expect(new Set(rows.map((row) => row[2])).size).toBe(1);
            expect(version.rows.filter((row) => row[1] === addonId)).toHaveLength(1);
            expect(rows[0]?.[0]).toBe(catalogId(`addon:${slug}:product:1`));
            expect(rows[1]?.[0]).toBe(catalogId(`addon:${slug}:product:2`));
        }
    });

    it('retires exactly the first product of each re-priced add-on in the migration, never the new one', () => {
        // Arrange
        const sql = readFileSync(join(MIGRATIONS, MIGRATION_0315), 'utf8');

        for (const slug of ['extra-accommodations-5', 'extra-experiences-1']) {
            // Assert
            expect(sql).toContain(
                `UPDATE "addon_product" SET "retired_at" = now() WHERE "id" = '${catalogId(`addon:${slug}:product:1`)}';`
            );
            expect(sql).not.toContain(`WHERE "id" = '${catalogId(`addon:${slug}:product:2`)}'`);
        }
    });

    it('keeps the ids of the first products byte-identical to the ones already migrated', () => {
        // The ids are the contract with live rows; a rename of the natural key would orphan them.
        expect(catalogId('addon:extra-accommodations-5:product:1')).toBe(
            '9236170b-3865-53af-891e-6f9eae3451cd'
        );
        expect(catalogId('addon:extra-experiences-1:product:1')).toBe(
            'b4c069e4-1e32-5098-a5e1-6420b3c45df7'
        );
    });

    it('the quota keys of the event and departure packs aggregate with SUM so a pack adds to the plan', () => {
        const strategy = (key: string) =>
            CATALOG_KEY_DEFINITIONS.find((definition) => definition.key === key)
                ?.aggregationStrategy;

        expect(strategy('max_venue_active_events')).toBe('SUM');
        expect(strategy('max_experience_departures')).toBe('SUM');
        expect(strategy('max_venue_guest_list_size')).toBe('SUM');
    });
});

describe('migration 0176 and GUARD:G18', () => {
    it('0176 is byte-identical to the generator for the original offers', () => {
        const sql = readFileSync(join(MIGRATIONS, MIGRATION_0176), 'utf8');
        // The add-ons published after 0176 are not in it; the two re-priced ones go back to
        // their first product (HOS-2742), which is the one 0176 inserted.
        const originalAddons = PRODUCTION_ADDON_CATALOG.filter(
            ({ slug }) =>
                !LATER_ADDON_SLUGS.has(slug) &&
                slug !== 'whatsapp-assistant' &&
                !slug.endsWith('-video-upload') &&
                !slug.startsWith('advanced-stats-')
        ).map((addon) => {
            const first = addon.product?.retiredProducts?.[0];
            return addon.product === null || first === undefined
                ? addon
                : {
                      ...addon,
                      product: {
                          chargeKind: addon.product.chargeKind,
                          cycle: addon.product.cycle,
                          compatibleVerticals: addon.product.compatibleVerticals,
                          price: first.price
                      }
                  };
        });
        const loads = [buildBillingOptionLoad(), ...buildAddonLoads({ addons: originalAddons })];
        expect(sql.slice(sql.indexOf('\n') + 1)).toBe(
            `${loads.map((load) => renderInsert({ load })).join('\n--> statement-breakpoint\n')}\n`
        );
    });

    it('G18 over the real history compares the prices and the add-ons, green', () => {
        const result = run();
        expect(result.exitCode, result.output).toBe(0);
        expect(result.output).toContain('billing_option 24 row(s)');
        expect(result.output).toContain('addon_product 37 row(s)');
    });

    it('mutation: without 0176 G18 is red and names every sellable plan option', () => {
        const result = run({ migrationsDir: migrationsWithout({ omit: [MIGRATION_0176] }) });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL load production catalog billing_option');
        expect(result.output).toContain('FAIL load production catalog addon_product');
        for (const row of buildBillingOptionLoad().rows) {
            expect(result.output).toContain(`key '${row[0]}'`);
        }
    });
});

/** Version 1 id of a plan, as 0144 derives it. */
function planVersionId({
    vertical,
    slug
}: {
    readonly vertical: string;
    readonly slug: string;
}): string {
    return catalogId(`plan:${vertical}:${slug}:version:1`);
}
