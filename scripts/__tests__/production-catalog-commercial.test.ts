import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
    it('loads nineteen add-ons, eighteen of them sellable, and leaves the properties pack out', () => {
        const [addon, version, entitlement, limit, product] = buildAddonLoads();
        expect(addon.rows.map((row) => row[1])).toEqual([
            'extra-accommodations-5',
            'extra-photos-20',
            'extra-photos-venue-20',
            'extra-photos-experience-20',
            'extra-venues-1',
            'extra-experiences-1',
            'visibility-boost-7d',
            'visibility-boost-30d',
            'visibility-boost-venue-7d',
            'visibility-boost-venue-30d',
            'visibility-boost-experience-7d',
            'visibility-boost-experience-30d',
            'whatsapp-assistant',
            'accommodation-video-upload',
            'venue-video-upload',
            'experience-video-upload',
            'advanced-stats-accommodation',
            'advanced-stats-venue',
            'advanced-stats-experience'
        ]);
        expect(addon.rows.some((row) => row[1] === 'extra-properties-5')).toBe(false);
        expect(version.rows).toHaveLength(19);
        expect(entitlement.rows.map((row) => row[2])).toEqual([
            ...Array(6).fill('featured_listing'),
            'whatsapp_assistant_access',
            'can_upload_accommodation_video',
            'can_upload_venue_video',
            'can_upload_experience_video',
            ...Array(3).fill('view_advanced_stats')
        ]);
        expect(limit.rows.map((row) => `${row[2]}+${row[3]}`)).toEqual([
            'max_accommodations+5',
            'max_photos_per_accommodation+20',
            'max_photos_per_venue+20',
            'max_photos_per_experience+20',
            'max_venues+1',
            'max_experiences+1',
            'max_whatsapp_interactions_per_month+300'
        ]);
        expect(product.rows.map((row) => `${row[3]} ${row[5]} ${row[6]} ${row[7]}`)).toEqual([
            '1300000 PERIODICO monthly {accommodation}',
            '500000 PERIODICO monthly {accommodation}',
            '500000 PERIODICO monthly {venue}',
            '500000 PERIODICO monthly {experience}',
            '1500000 PERIODICO monthly {venue}',
            '1500000 PERIODICO monthly {experience}',
            '500000 UNA_VEZ null {accommodation}',
            '1500000 UNA_VEZ null {accommodation}',
            '500000 UNA_VEZ null {venue}',
            '1500000 UNA_VEZ null {venue}',
            '500000 UNA_VEZ null {experience}',
            '1500000 UNA_VEZ null {experience}',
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

describe('migration 0176 and GUARD:G18', () => {
    it('0176 is byte-identical to the generator for the original offers', () => {
        const sql = readFileSync(join(MIGRATIONS, MIGRATION_0176), 'utf8');
        const originalAddons = PRODUCTION_ADDON_CATALOG.filter(
            ({ slug }) =>
                slug !== 'extra-photos-venue-20' &&
                slug !== 'extra-photos-experience-20' &&
                slug !== 'whatsapp-assistant' &&
                slug !== 'accommodation-video-upload' &&
                slug !== 'venue-video-upload' &&
                slug !== 'experience-video-upload' &&
                !slug.startsWith('advanced-stats-')
        );
        const loads = [buildBillingOptionLoad(), ...buildAddonLoads({ addons: originalAddons })];
        expect(sql.slice(sql.indexOf('\n') + 1)).toBe(
            `${loads.map((load) => renderInsert({ load })).join('\n--> statement-breakpoint\n')}\n`
        );
    });

    it('G18 over the real history compares the prices and the add-ons, green', () => {
        const result = run();
        expect(result.exitCode, result.output).toBe(0);
        expect(result.output).toContain('billing_option 24 row(s)');
        expect(result.output).toContain('addon_product 18 row(s)');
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
