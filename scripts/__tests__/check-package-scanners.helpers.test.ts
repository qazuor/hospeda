/**
 * @fileoverview The in-file detector cases of the vitest originals that
 * `check:package-scanners` (HOS-2808 T-7.4) replaced, ported verbatim: each pins what a
 * detector catches and what it must ignore, independent of the real tree. Strings a scanner
 * of `scripts/` could match are built by concatenation.
 */
import { describe, expect, it } from 'vitest';
import {
    countCoveredPeriodInserts,
    missingComplementHooks,
    SUMMARY_ENV_SOURCE,
    zeroCallViolates
} from '../package-scanners/rules-billing.js';
import {
    hasProcessEnvAccess,
    helpSpecifiersOf,
    isAiSdkImport,
    isDbImport,
    isNotificationsImport,
    toScannableCode
} from '../package-scanners/rules-boundaries.js';
import { DBSCHEMA_IMPORT, writesPublicationStatus } from '../package-scanners/rules-db.js';
import { PLACEHOLDER_MARKER } from '../package-scanners/rules-i18n.js';
import {
    closedChargeSnapshotViolations,
    domainEventOrderViolations,
    passesCompletedViolations,
    shareProviderReadViolations,
    sweepSingleModeViolations
} from '../package-scanners/rules-repo-scan.js';
import { ACCOMMODATION_TIER, codeOnly } from '../package-scanners/rules-schemas.js';
import { parseWeightTable } from '../package-scanners/rules-seed-catalog.js';
import { PHONE } from '../package-scanners/rules-seed-fixtures.js';
import {
    CHECK_INVOCATION,
    extractExecuteSearchBodies,
    findParamsPaginationReads,
    STATIC_I18N_REFERENCE,
    WRITE_HOOK_INVOCATION
} from '../package-scanners/rules-service-core.js';
import {
    CANCEL_CALL,
    stripCommentsKeepStrings
} from '../package-scanners/rules-service-core-sites.js';

const SINGLE = `'${'sin'}gle'`;

describe('repo-wide scanners', () => {
    it('closed-charge: flags a synthetic second consumer', () => {
        expect(
            closedChargeSnapshotViolations([
                {
                    path: 'packages/service-core/src/other.ts',
                    source: 'closedChargeSnapshots.find({ chargeIds })'
                }
            ])
        ).toHaveLength(1);
    });

    it('passes-completed: flags a second writer', () => {
        expect(
            passesCompletedViolations([
                { path: 'apps/api/src/cron/other.ts', source: 'passesCompleted: []' }
            ])
        ).toHaveLength(1);
    });

    it('share-provider-read: reports planted violations', () => {
        expect(
            shareProviderReadViolations([
                { path: 'packages/service-core/src/x.ts', source: 'shareProviderReadForAct()' },
                { path: 'apps/api/src/y.ts', source: 'memoizeInProviderReadScope()' }
            ])
        ).toHaveLength(2);
    });

    it('sweep-single: flags the mode in a production caller, through a variable, and ignores tests', () => {
        const call = 'runReconciliation' + 'Sweep';
        expect(
            sweepSingleModeViolations([
                {
                    path: 'apps/api/src/cron/jobs/x.ts',
                    source: `await ${call}({ mode: ${SINGLE} }, ports);`
                }
            ])
        ).toHaveLength(1);
        expect(
            sweepSingleModeViolations([
                {
                    path: 'apps/api/src/cron/jobs/x.ts',
                    source: `const m = ${SINGLE}; await ${call}({ mode: m }, ports);`
                }
            ])
        ).toHaveLength(1);
        expect(
            sweepSingleModeViolations([
                {
                    path: 'packages/service-core/test/integration/services/a.test.ts',
                    source: `${call}({ mode: ${SINGLE} }, ports)`
                }
            ])
        ).toEqual([]);
    });

    it('domain-event-order: the seq tie-break stays mandatory for every table but mail_delivery_event', () => {
        // The outgoing-mail lateral (HOS-3771): its table has no seq column, and the
        // received_at tie-break it carries is what the rule asks domain_event for.
        expect(
            domainEventOrderViolations({
                name: 'x.ts',
                source: [
                    'sql`',
                    '  LEFT JOIN LATERAL (',
                    '    SELECT d2.event FROM mail_delivery_event d2',
                    '    WHERE d2.provider_message_id = m.provider_message_id',
                    '    ORDER BY d2.occurred_at DESC, d2.received_at DESC',
                    '    LIMIT 1',
                    '  ) d ON true',
                    '`'
                ].join('\n')
            })
        ).toEqual([]);

        // The rule is not loosened: a real domain_event ordering without seq still fails.
        expect(
            domainEventOrderViolations({
                name: 'y.ts',
                source: [
                    'sql`',
                    '  SELECT * FROM domain_event',
                    '  WHERE aggregate_id = 1',
                    '  ORDER BY occurred_at DESC',
                    '`'
                ].join('\n')
            })
        ).toHaveLength(1);

        // The exact table only: any other table that merely starts the same fails too.
        expect(
            domainEventOrderViolations({
                name: 'z.ts',
                source: [
                    'sql`',
                    '  SELECT * FROM mail_delivery_event_archive',
                    '  ORDER BY occurred_at DESC',
                    '`'
                ].join('\n')
            })
        ).toHaveLength(1);

        // The Drizzle half of the rule keeps its own requirement.
        expect(
            domainEventOrderViolations({
                name: 'w.ts',
                source: 'db.select().from(domainEvent).orderBy(desc(domainEvent.occurredAt))'
            })
        ).toHaveLength(1);
        expect(
            domainEventOrderViolations({
                name: 'v.ts',
                source: 'db.select().from(domainEvent).orderBy(desc(domainEvent.occurredAt), asc(domainEvent.seq))'
            })
        ).toEqual([]);
    });
});

describe('service-core detectors', () => {
    it('no-static-i18n: flags static imports and exports, allows dynamic and type-only imports', () => {
        const i18n = `'@repo/${'i18n'}`;
        for (const source of [
            `import { trans } from ${i18n}';`,
            `import { trans } from ${i18n}/web';`,
            `import ${i18n}';`,
            `export { trans } from ${i18n}';`
        ]) {
            expect(STATIC_I18N_REFERENCE.test(source), source).toBe(true);
        }
        for (const source of [
            `import type { Locale } from ${i18n}';`,
            `const copy = import(${i18n}/locales/es/venue.json', {\n    with: { type: 'json' }\n});`
        ]) {
            expect(STATIC_I18N_REFERENCE.test(source), source).toBe(false);
        }
    });

    it('search-pagination: flags a destructure and a property access, ignores ctx reads', () => {
        const reads = (source: string): string[] =>
            extractExecuteSearchBodies(source).flatMap(findParamsPaginationReads);
        expect(
            reads(
                'protected async _executeSearch(params, a, ctx) { const { page = 1, q } = params; }'
            )
        ).toEqual(['page']);
        expect(
            reads('protected async _executeSearch(params, a, ctx) { return params.sortBy; }')
        ).toEqual(['sortBy']);
        expect(
            reads(
                'protected async _executeSearch(params, a, ctx) { const { q } = params; const page = ctx.pagination?.page; }'
            )
        ).toEqual([]);
    });

    it('write-path: the regexes catch the exact defect each one exists for', () => {
        expect('await Promise.resolve(permissionCheck(actor, entity));').toMatch(CHECK_INVOCATION);
        expect('await this._canUpdateVisibility(a, e, v);').toMatch(WRITE_HOOK_INVOCATION);
        expect('this._canUpdate.bind(this),').not.toMatch(WRITE_HOOK_INVOCATION);
    });

    it('provider-cancel: detects a cancel call in code but not in a comment', () => {
        const call = 'await ports.provider.cancel({ authorizationId })';
        expect(CANCEL_CALL.test(stripCommentsKeepStrings(call))).toBe(true);
        expect(CANCEL_CALL.test(stripCommentsKeepStrings(`// ${call}`))).toBe(false);
        expect(CANCEL_CALL.test(stripCommentsKeepStrings(`/* ${call} */`))).toBe(false);
    });
});

describe('billing detectors', () => {
    it('covered-period: recognises every syntax it claims to', () => {
        const ins = '.ins' + 'ert(';
        const table = 'covered' + '_period';
        expect(countCoveredPeriodInserts(`await tx${ins}coveredPeriods).values({})`)).toBe(1);
        expect(countCoveredPeriodInserts(`await tx\n  ${ins}\n    coveredPeriods\n  )`)).toBe(1);
        expect(countCoveredPeriodInserts(`db${ins}schema.coveredPeriods)`)).toBe(1);
        expect(
            countCoveredPeriodInserts(
                `import { coveredPeriods as cp } from '@repo/db'; tx${ins}cp)`
            )
        ).toBe(1);
        expect(
            countCoveredPeriodInserts(`sql\`insert into public.${table} (id) values (1)\``)
        ).toBe(1);
        expect(countCoveredPeriodInserts(`INSERT INTO "${table}" (id)`)).toBe(1);
        expect(countCoveredPeriodInserts(`${'CO'}PY ${table} FROM STDIN`)).toBe(1);
        expect(countCoveredPeriodInserts('coveredPeriodModel.create({})')).toBe(1);
        expect(countCoveredPeriodInserts('tx.update(coveredPeriods).set({})')).toBe(0);
        expect(countCoveredPeriodInserts(`INSERT INTO ${table}_note (id)`)).toBe(0);
    });

    it('zero-call: rejects an injected provider method while ignoring comments', () => {
        expect(zeroCallViolates('const note = "readAuthorization";')).toBe(true);
        expect(zeroCallViolates('// readAuthorization\nconst safe = true;')).toBe(false);
    });

    it('summary-window: the env detector catches an env read', () => {
        expect(SUMMARY_ENV_SOURCE.test('const minutes = process.env.X; windowMinutes: 60;')).toBe(
            true
        );
    });

    it('complement-hooks: removing or reordering a hook is detected', () => {
        expect(
            missingComplementHooks(
                'async function suspendForArrears() { await writeArrearsSuspension(); }'
            )
        ).toContain('S6 pause must follow writeArrearsSuspension');
        expect(
            missingComplementHooks(
                'async function cancelActiveSubscription() { await writeS11Cancellation(); }'
            )
        ).toContain('S11 hook');
        expect(
            missingComplementHooks(
                'async function cancelActiveSubscription() { await cancelComplementsByS11Rule(); await writeS11Cancellation(); }'
            )
        ).toContain('S11 complement hook must follow writeS11Cancellation');
    });
});

describe('db detectors', () => {
    it('listing-publication: detects the patterns it forbids (positive control)', () => {
        expect(writesPublicationStatus('UPDATE venues SET publication_status = $1')).toBe(true);
        expect(writesPublicationStatus('db.update(t).set({ publicationStatus: x })')).toBe(true);
    });

    it('db-utils: the regex catches a dbschema import and ignores prose', () => {
        expect(
            DBSCHEMA_IMPORT.test("import { venues } from '../../schemas/venue/venue.dbschema.ts';")
        ).toBe(true);
        expect(DBSCHEMA_IMPORT.test("export * from './r_venue_feature.dbschema.ts';")).toBe(true);
        expect(DBSCHEMA_IMPORT.test(' * so the utils barrel never loads a dbschema module.')).toBe(
            false
        );
    });
});

describe('schemas, i18n, boundaries and seed detectors', () => {
    it('nested-embed: blanks strings without swallowing the code after them, and ignores prose', () => {
        const stripped = codeOnly(
            [
                "const url = 'https://cdn.example.com/x';",
                'export const Foo = z.object({ a: AccommodationProtectedSchema });',
                "const other = 'y';"
            ].join('\n')
        );
        expect(stripped).toContain('export const Foo');
        expect(ACCOMMODATION_TIER.test(stripped)).toBe(true);
        expect(stripped).not.toContain('cdn.example.com');
        const prose = [
            '/** Never embed AccommodationProtectedSchema here. */',
            '// AccommodationAdminSchema is fine for the admin tier.',
            "const msg = 'AccommodationPublicSchema';"
        ].join('\n');
        expect(ACCOMMODATION_TIER.test(codeOnly(prose))).toBe(false);
    });

    it('locale markers: the three shapes that shipped match, ordinary copy does not', () => {
        expect(PLACEHOLDER_MARKER.test('[EN] La capacidad no puede ser menor a 1')).toBe(true);
        expect(PLACEHOLDER_MARKER.test('[PT] La capacidad no puede ser menor a 1')).toBe(true);
        expect(PLACEHOLDER_MARKER.test('[TODO]')).toBe(true);
        expect(PLACEHOLDER_MARKER.test('La capacidad no puede ser menor a 1')).toBe(false);
        expect(PLACEHOLDER_MARKER.test('Capacity cannot be lower than 1')).toBe(false);
    });

    it('ai-core: detects process.env in code, not in comments or strings', () => {
        expect(
            hasProcessEnvAccess(toScannableCode('export const key = process.env.SECRET_KEY;').code)
        ).toBe(true);
        const fixture = [
            '/** Never read from process.env (AC-4). */',
            '// process.env is forbidden here',
            "const doc = 'reads process.env at runtime';",
            'export const x = 1;'
        ].join('\n');
        expect(hasProcessEnvAccess(toScannableCode(fixture).code)).toBe(false);
    });

    it('ai-core: extracts multi-line import specifiers and ignores lookalikes', () => {
        const { importSpecifiers } = toScannableCode(
            [
                "import { getDb } from '@repo/db';",
                'import {',
                '    generateText',
                "} from 'ai';",
                "import type { Foo } from '@ai-sdk/openai';",
                "export { bar } from '@repo/notifications';"
            ].join('\n')
        );
        expect(importSpecifiers).toEqual(
            expect.arrayContaining(['@repo/db', 'ai', '@ai-sdk/openai', '@repo/notifications'])
        );
        const lookalikes = toScannableCode(
            [
                "import { x } from '@repo/ai-core';",
                "import { y } from '@repo/db-utils';",
                "import { z } from 'main';"
            ].join('\n')
        ).importSpecifiers;
        expect(lookalikes.some(isDbImport)).toBe(false);
        expect(lookalikes.some(isAiSdkImport)).toBe(false);
        expect(lookalikes.some(isNotificationsImport)).toBe(false);
    });

    it('help: reads every import form, side-effect imports included', () => {
        expect(
            helpSpecifiersOf(
                "import { parse } from 'yaml';\nexport * from './x';\nimport 'node:fs';\nimport {\n  a\n} from 'marked';\nconst m = import('fs');"
            )
        ).toEqual(['yaml', './x', 'node:fs', 'marked', 'fs']);
    });

    it('poi weights: parses the table, and refuses a source without one', () => {
        const table = parseWeightTable(
            'const WEIGHT_BY_CATEGORY: Readonly<Record<string, number>> = {\n    museum: 100,\n    health: 25\n};'
        );
        expect(table).toEqual({ museum: 100, health: 25 });
        expect(() => parseWeightTable('const OTHER = {};')).toThrow(/WEIGHT_BY_CATEGORY/);
    });

    it('no-phone: the phone pattern catches the shapes it names, not prices or years', () => {
        expect(PHONE.test('Llamanos al +54 3442 123456')).toBe(true);
        expect(PHONE.test('Escribinos al 3442-123456')).toBe(true);
        expect(PHONE.test('Escribinos al 0344 442 1234')).toBe(true);
        expect(PHONE.test('Abrimos desde 2019 y cobramos 1500 pesos')).toBe(false);
    });
});
