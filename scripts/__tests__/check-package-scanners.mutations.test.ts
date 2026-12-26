/**
 * @fileoverview One failing fixture per `check:package-scanners` rule (HOS-2808 T-7.4).
 *
 * Each case overlays the real tree with the defect its rule exists to catch: a planted file
 * for the scanners, a text replacement (whose `from` must exist) or a JSON edit for the
 * rules over named files. A rule that throws reports a violation too, but every case here
 * asserts a violation message, not a throw. Strings a scanner of `scripts/` could match are
 * built by concatenation.
 */
import { describe, expect, it } from 'vitest';
import { PACKAGE_SCANNER_RULES, run } from '../check-package-scanners.js';
import {
    jsonSet,
    listReal,
    type OverlayEdit,
    overlay,
    readReal,
    SHARED_CACHE
} from './helpers/package-scanners-overlay.js';

const SC = 'packages/service-core/src';
const BILLING = `${SC}/services/billing`;
const DB = 'packages/db/src';
const MIG = `${DB}/migrations`;
const SEED = 'packages/seed/src';
const DATA = `${SEED}/data`;
const LOC = 'packages/i18n/src/locales';
const PLANT = 'zz-planted-fixture';

/** A planted file. */
const add = (path: string, content: string): OverlayEdit => ({ path, add: content });
/** A replacement in a real file. */
const sub = (path: string, from: string, to: string, all = false): OverlayEdit => ({
    path,
    from,
    to,
    all
});

describe('page-size-within-cap diagnostics', () => {
    const path = 'packages/db/src/page-size-fixture.ts';
    const capPath = 'packages/db/src/base/base.model.ts';
    const rules = PACKAGE_SCANNER_RULES.filter(({ id }) => id === 'page-size-within-cap');

    it.each([
        'const take = { pageSize: 201 };',
        'const TAKE = 2_001; const take = { pageSize: TAKE };',
        'const pageSize = 201; const take = { pageSize };',
        'const TAKE = 201 as const; const take = { pageSize: TAKE };',
        'const take = { pageSize: 201 as const };',
        'const pageSize = 201 as const; const take = { pageSize };'
    ])('rejects an oversized page and reports its line: %s', (source) => {
        const { exitCode, output } = run({
            rules,
            overrides: overlay([{ path, add: `// fixture\n${source}\n` }]),
            cache: SHARED_CACHE
        });
        expect(exitCode).toBe(1);
        expect(output).toContain(`${path}:2: pageSize`);
    });

    it('accepts a shorthand constant exactly at the cap', () => {
        const { exitCode } = run({
            rules,
            overrides: overlay([{ path, add: 'const pageSize = 200 as const; ({ pageSize });' }]),
            cache: SHARED_CACHE
        });
        expect(exitCode).toBe(0);
    });

    it('fails if the cap cannot be read', () => {
        const { exitCode, output } = run({
            rules,
            overrides: overlay([{ path: capPath, remove: true }])
        });
        expect(exitCode).toBe(1);
        expect(output).toContain('missing or invalid numeric MAX_PAGE_SIZE');
    });

    it('fails if a legacy social exception becomes stale', () => {
        const { exitCode, output } = run({
            rules,
            overrides: overlay([
                sub(
                    'packages/service-core/src/services/social/social-setting.service.ts',
                    'pageSize: 1000',
                    'pageSize: 200'
                )
            ]),
            cache: SHARED_CACHE
        });
        expect(exitCode).toBe(1);
        expect(output).toContain('social-setting.service.ts:1000: stale F3 exception');
    });
});

const POI_DIR = `${DATA}/pointOfInterest`;
const FIRST_POI = listReal(POI_DIR).find((name) => name.endsWith('.json')) ?? '';

/** rule id → the edits that must make it fail. */
const MUTATIONS: Readonly<Record<string, readonly OverlayEdit[]>> = {
    'domain-event-order-tiebreak': [
        add(`${DB}/${PLANT}.ts`, 'db.select().from(domainEvent).orderBy(domainEvent.occurredAt);')
    ],
    'share-provider-read-for-act': [add(`${SC}/${PLANT}.ts`, 'shareProviderReadForAct();')],
    'passes-completed-only-with-rows': [
        add(`apps/api/src/${PLANT}.ts`, 'const row = { passesCompleted: [] };')
    ],
    'closed-charge-snapshots-single-consumer': [
        add(`${SC}/${PLANT}.ts`, 'closedChargeSnapshots.find({ chargeIds });')
    ],
    'sweep-single-mode-test-only': [
        add(
            `apps/api/src/${PLANT}.ts`,
            `await runReconciliationSweep({ mode: '${'sin'}gle' }, ports);`
        )
    ],
    'record-charge-insert-discipline': [
        sub(
            `${BILLING}/payment/record-charge-fact.service.ts`,
            '.insert(payments)',
            '.from(payments);\n.insert(payments)'
        )
    ],
    'zero-call-checks-no-provider': [
        sub(
            `${BILLING}/reconciliation/sweep/zero-call-ports.ts`,
            'import',
            "import { x } from '@repo/payments';\nimport"
        )
    ],
    'summary-window-source': [
        sub(
            `${BILLING}/reconciliation/summary/run-summary-tick.service.ts`,
            "values?.['19']?.minutes",
            'process.env.MINUTES'
        )
    ],
    'activation-after-commit': [
        sub(
            `${BILLING}/subscription/activate-subscription.service.ts`,
            'afterSubscriptionActivated(',
            'skipped(',
            true
        )
    ],
    'complement-hooks': [
        sub(
            `${BILLING}/subscription/suspend-for-arrears.service.ts`,
            'pauseComplementsS32(',
            'skipped(',
            true
        )
    ],
    'covered-period-insert-sites': [
        add(`${SC}/${PLANT}.ts`, `await tx.ins${'ert'}(coveredPeriods).values({});`)
    ],
    'permanent-grant-rejections': [
        add(`${BILLING}/grant/${PLANT}.ts`, "throw new Error('PERMANENT_GRANT_PLANTED_REASON');")
    ],
    'newsletter-footer-contract': [
        sub(
            `${SC}/services/newsletter/newsletter-subscriber.service.ts`,
            'uniform public acknowledgment',
            'acknowledgment',
            true
        )
    ],
    'test-files-do-not-import-tests': [
        add(`packages/service-core/test/${PLANT}.test.ts`, "import { x } from './other.test';")
    ],
    'no-random-plan-version-rank': [
        add(`packages/service-core/test/integration/${PLANT}.ts`, 'const rank = Math.random();')
    ],
    'no-static-i18n-import': [add(`${SC}/${PLANT}.ts`, "import { trans } from '@repo/i18n';")],
    'entity-revalidation-carries-id': [
        sub(`${SC}/services/post/post.service.ts`, 'scheduleRevalidation', 'skipped', true)
    ],
    'page-size-within-cap': [
        sub(
            'apps/api/src/routes/accommodation/protected/hostFavoritesBreakdown.ts',
            'const FAVORITES_PAGE_SIZE = 200;',
            'const FAVORITES_PAGE_SIZE = 201;'
        )
    ],
    'search-pagination-from-ctx': [
        add(
            `${SC}/services/${PLANT}.ts`,
            'protected async _executeSearch(params, a, ctx) { return params.sortBy; }'
        )
    ],
    'degraded-is-forwarded': [
        add(`${SC}/services/${PLANT}.ts`, 'resolveInitialModerationState({ degraded: false });')
    ],
    'publish-eligibility-canonical-predicate': [
        add(`${SC}/${PLANT}.ts`, "if (eligibility === 'first_publish') publish();")
    ],
    'write-path-existence-disclosure': [
        sub(`${SC}/base/base.service.ts`, 'maskForeignRowRefusal(', 'skipped(', true)
    ],
    'provider-cancel-sites': [
        add(`${BILLING}/${PLANT}.ts`, 'await ports.provider.cancel({ authorizationId });')
    ],
    'featured-media-single-implementation': [
        add(`${SC}/${PLANT}.ts`, 'const row = { isFeatured: true };')
    ],
    'last-swept-at-writer': [add(`${DB}/${PLANT}.ts`, 'db.update(t).set({ lastSweptAt: now });')],
    'business-lines-backfill': [
        sub(`${MIG}/0191_confused_violations.sql`, "WHEN 'BOLICHE'", "WHEN 'DISCO'")
    ],
    'model-table-name-registration': [
        add(
            `${DB}/models/${PLANT}/${PLANT}.model.ts`,
            "export class ZzModel extends BaseModelImpl {\n    protected table = zzRows;\n    getTableName(): string { return 'other'; }\n}"
        )
    ],
    'location-exception-events-append-only': [
        add(`${DB}/${PLANT}.ts`, 'db.delete(locationExceptionEvents);')
    ],
    'listing-publication-single-writer': [
        add(`${DB}/${PLANT}.ts`, 'db.update(t).set({ publicationStatus: x });')
    ],
    'db-utils-barrel-stays-schema-free': [
        add(
            `${DB}/utils/${PLANT}.ts`,
            "import { venues } from '../schemas/venue/venue.dbschema.ts';"
        )
    ],
    'hos2336-expand-only': [
        sub(
            `${MIG}/0237_hos2336_partner_types_catalog.sql`,
            'CREATE TABLE "partner_types"',
            'CREATE TABLE "partner_typez"'
        )
    ],
    'hos919-expand-only': [
        sub(
            `${MIG}/0229_hos919_provider_trade_categories.sql`,
            'ALTER TABLE "alliance_leads" ADD COLUMN "category_slugs" text[];',
            'ALTER TABLE "alliance_leads" ADD COLUMN "category_slugs" text[];\nALTER TABLE "host_trades" DROP COLUMN "category";'
        )
    ],
    'hos296-role-backfill': [
        sub(
            `${MIG}/0069_mushy_captain_america.sql`,
            'WHERE "role" <> \'SYSTEM\'::"role_enum"',
            'WHERE true'
        )
    ],
    'media-asset-url': [
        sub(
            'packages/schemas/src/common/content-media.schema.ts',
            'mediaAssetUrl',
            'mediaUrl',
            true
        )
    ],
    'safe-external-url': [
        add(`packages/schemas/src/${PLANT}.ts`, "const ok = url.startsWith('https:');")
    ],
    'array-query-param-enum': [
        add(
            `packages/schemas/src/${PLANT}.ts`,
            'const q = { colors: createArrayQueryParam(z.string()) };'
        )
    ],
    'accommodation-nested-embed': [
        add(
            `packages/schemas/src/entities/${PLANT}/${PLANT}.ts`,
            'export const Zz = z.object({ a: AccommodationProtectedSchema });'
        )
    ],
    'test-clock-never-in-production': [
        add(`apps/api/src/${PLANT}.ts`, "import { clock } from '@repo/test-clock';")
    ],
    'contract-testing-never-in-production': [
        add(
            `apps/api/src/${PLANT}.ts`,
            "import { sim } from '@repo/billing-verticals-contract/testing';"
        )
    ],
    'payments-fake-never-in-production': [
        add(
            `apps/api/src/${PLANT}.ts`,
            "import { startFakeProviderServer } from '@repo/payments/fake-server';"
        )
    ],
    'payments-package-boundary': [
        jsonSet('packages/payments/package.json', 'dependencies.drizzle-orm', '1.0.0')
    ],
    'ai-core-isolation': [
        add(`packages/ai-core/src/${PLANT}.ts`, 'export const key = process.env.SECRET_KEY;')
    ],
    'env-schema-purity': [
        sub(
            'apps/web/src/env-schema.ts',
            "import { z } from 'zod';",
            "import { z } from 'zod';\nimport { join } from 'node:path';"
        )
    ],
    'utm-only-through-helper': [
        add(`packages/notifications/src/${PLANT}.ts`, "const link = '?utm_source=mail';")
    ],
    'auth-ui-fallback-translations': [
        sub(
            'packages/auth-ui/src/hooks/use-auth-translations.ts',
            'const fallbacks: Record<string, string> = {',
            "const fallbacks: Record<string, string> = {\n        planted: 'one of @$!%*?&',"
        )
    ],
    'subscribe-destination-canonical': [
        sub(
            'packages/verticals/src/publication/subscribe-destination.ts',
            'evaluateTrialStart',
            'skipped',
            true
        )
    ],
    'help-runtime-imports': [
        sub(
            'packages/help/src/index.ts',
            "export * from './anchors';",
            `export * from './${PLANT}';\nexport * from './anchors';`
        ),
        add(`packages/help/src/${PLANT}.ts`, "import 'node:fs';\n")
    ],
    'venue-listing-amenities-i18n': [jsonSet(`${LOC}/en/venue.json`, 'listing.amenities', '')],
    'listing-faq-intro-copy': [
        jsonSet(
            `${LOC}/es/listing.json`,
            'owner.editor.faqManager.channelIntro.summary',
            'Datos estructurados JSON-LD'
        )
    ],
    'auth-footer-copyright': [
        {
            path: `${LOC}/en/footer.json`,
            json: (doc) => {
                doc.allRightsReserved = (
                    JSON.parse(readReal(`${LOC}/es/footer.json`)) as { allRightsReserved: string }
                ).allRightsReserved;
            }
        }
    ],
    'benefits-whatsapp-support-scope': [
        jsonSet(`${LOC}/pt/benefits.json`, 'description', 'Suporte por WhatsApp')
    ],
    'admin-signin-errors-i18n': [
        jsonSet(`${LOC}/es/admin-pages.json`, 'auth.signin.errors.generic', '')
    ],
    'admin-tour-i18n': [jsonSet(`${LOC}/es/admin-common.json`, 'tour.skip', undefined)],
    'admin-whats-new-i18n': [jsonSet(`${LOC}/es/admin-whats-new.json`, 'badge.label', 'nuevo')],
    'regional-generic-copy': [
        jsonSet(
            `${LOC}/es/contact.json`,
            'page.description',
            'Escribinos desde Concepción del Uruguay'
        )
    ],
    'locale-placeholder-markers': [
        jsonSet(
            `${LOC}/es/common.json`,
            'plantedMarker',
            '[EN] La capacidad no puede ser menor a 1'
        )
    ],
    'i18n-key-coverage': [jsonSet(`${LOC}/en/common.json`, 'plantedExtra', 'extra')],
    'venue-neutral-funnel-copy': [
        jsonSet(`${LOC}/es/venue.json`, 'listing.subtitle', 'El mejor restaurante')
    ],
    'seed-tag-files': [add(`${DATA}/tag/${PLANT}.json`, '{}')],
    'seed-sponsorship': [add(`${DATA}/sponsorshipPackage/${PLANT}.json`, '{}')],
    'seed-destination-content-faqs': [
        jsonSet(`${DATA}/destination/002-destination-colon.json`, 'faqs', [])
    ],
    'seed-destination-coordinates': [
        jsonSet(
            `${DATA}/destination/017-destination-san-justo.json`,
            'location.coordinates.long',
            '-58.55'
        )
    ],
    'seed-listing-fixtures-publication-status': [
        jsonSet(
            `${DATA}/venue/006-venue-uruguay-bar-el-rinconcito.json`,
            'publicationStatus',
            'PUBLISHED'
        )
    ],
    'seed-example-user-slug-ascii': [
        jsonSet(`${DATA}/user/example/004-user-ana-rodríguez.json`, 'slug', 'ana-rodríguez')
    ],
    'seed-no-phone-in-public-text': [
        {
            path: `${DATA}/venue/faqs/001-venueFaq-la-parrilla-del-puerto.json`,
            json: (doc) => {
                const faqs = doc.faqs as { answer: string }[];
                if (faqs[0]) faqs[0].answer = 'Escribinos por WhatsApp al 03442 123456.';
            }
        }
    ],
    'seed-venue-allergen-features': [
        {
            path: `${SEED}/manifest-required.json`,
            json: (doc) => {
                doc.features = (doc.features as string[]).filter(
                    (file) => file !== '098-feature-nut_free_options.json'
                );
            }
        }
    ],
    'seed-venue-cuisine-features': [
        jsonSet(`${DATA}/feature/101-feature-italian_cuisine.json`, 'lifecycleState', 'INACTIVE')
    ],
    'seed-venue-night-catalog-items': [
        jsonSet(`${DATA}/feature/107-feature-dj_sets.json`, 'applicableVerticals', [
            'venue',
            'accommodation'
        ])
    ],
    'seed-laura-vega-editorial-bio': [
        jsonSet(
            `${DATA}/user/example/006-user-laura-vega.json`,
            'profile.bio',
            'Otra biografía sobre las termas de Federación.'
        )
    ],
    'seed-data-migrations-identity': [
        add(
            `${SEED}/data-migrations/0007-${PLANT}.ts`,
            `export const meta = { name: '0007-${PLANT}' };`
        )
    ],
    'seed-first-time-setup-doc': [
        sub(
            'docs/deployment/first-time-setup.md',
            '--required --poi-catalog --exclude=users',
            '--required --exclude=users'
        )
    ],
    'seed-poi-orchestration': [
        sub(`${SEED}/required/index.ts`, 'seedPointsOfInterest(context)', 'skipped(context)')
    ],
    'seed-poi-tourism-weights': [jsonSet(`${POI_DIR}/${FIRST_POI}`, 'displayWeight', 7)],
    'feedback-admin-integration': [
        sub('apps/admin/src/routes/__root.tsx', 'AdminFeedbackHeadlessHost', 'Skipped', true)
    ],
    'feedback-api-integration': [{ path: 'apps/api/src/services/feedback/retry.ts', remove: true }],
    'feedback-web-integration': [
        sub('apps/web/src/pages/[lang]/feedback/index.astro', 'noindex', 'index', true)
    ]
};

describe('check:package-scanners — one failing fixture per rule', () => {
    it('covers every rule, and nothing else', () => {
        expect(Object.keys(MUTATIONS).sort()).toEqual(
            PACKAGE_SCANNER_RULES.map((rule) => rule.id).sort()
        );
    });

    it.each(
        PACKAGE_SCANNER_RULES.map((rule) => [rule.id, rule] as const)
    )('%s fails on its defect', (id, rule) => {
        const { results, exitCode } = run({
            rules: [rule],
            overrides: overlay(MUTATIONS[id] ?? []),
            cache: SHARED_CACHE
        });
        const violations = results[0]?.violations ?? [];
        expect(exitCode).toBe(1);
        expect(violations.length).toBeGreaterThan(0);
        expect(violations.join('\n')).not.toMatch(/^the rule threw/m);
    });

    it.each([
        ['admin-signin-errors-i18n', 'admin-pages', 'auth.signin.errors.generic'],
        ['admin-tour-i18n', 'admin-common', 'tour.skip'],
        ['admin-whats-new-i18n', 'admin-whats-new', 'badge.label']
    ])('%s asks the panel texts only in es', (id, ns, key) => {
        const { results, exitCode } = run({
            rules: PACKAGE_SCANNER_RULES.filter((rule) => rule.id === id),
            overrides: overlay([
                { path: `${LOC}/pt/${ns}.json`, remove: true },
                jsonSet(`${LOC}/en/${ns}.json`, key, undefined)
            ]),
            cache: SHARED_CACHE
        });
        expect(results).toHaveLength(1);
        expect(results[0]?.violations).toEqual([]);
        expect(exitCode).toBe(0);
    });
});
