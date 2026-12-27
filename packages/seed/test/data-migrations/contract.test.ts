/**
 * @fileoverview
 * One contract for every seed data-migration module (HOS-2807 T-6.4).
 *
 * Every `src/data-migrations/NNNN-*.ts` file is imported and checked against
 * the rules that hold for all of them, so a per-migration test only needs to
 * assert what is specific to its migration (the rows it writes, the SQL it
 * runs, the exact grants or columns it names).
 *
 * The rules:
 *
 * 1. **Discovery.** The contract iterates at least {@link MODULE_FLOOR}
 *    modules, and exactly the set the runner's `discoverMigrationFiles`
 *    loads. A contract that silently iterated nothing would pass forever.
 * 2. **Shape.** `meta` parses against the strict runtime mirror of
 *    `SeedMigrationMeta`; `meta.name` is the filename stem (the ledger key);
 *    `up` is exported; `requiresColumns`, when present, is non-empty, unique
 *    and spelt as physical snake_case identifiers.
 * 3. **Deletion is declared.** A module whose source removes rows declares
 *    `destructive: true`.
 * 4. **Classification is frozen.** The `example` group, `destructive: true`
 *    and `contentOnly: true` each change how a migration runs in production
 *    (refused, gated, never baseline-stamped). The modules carrying each one
 *    are listed here, so adding or flipping one is a reviewed edit of this
 *    file instead of a silent change to the module.
 * 5. **Re-run over a converged database.** `up` runs twice against
 *    {@link createConvergedDatabaseFake}: both runs resolve, return the same
 *    result and issue the same calls. The modules in
 *    {@link PRECONDITION_REFUSALS} refuse that database by design; they must
 *    reject with their declared message instead.
 *
 * The fixtures under `__fixtures__/contract/` prove the same checker rejects
 * a malformed module.
 *
 * @module test/data-migrations/contract
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverMigrationFiles } from '../../src/data-migrations/discover.js';
import type { SeedMigrationModule } from '../../src/data-migrations/types.js';
import { createConvergedDatabaseFake } from './__helpers__/converged-database-fake.js';
import {
    type ContractMeta,
    collectContractViolations,
    type LoadedMigrationSource,
    loadMigrationSources
} from './__helpers__/migration-contract.js';

const MIGRATIONS_DIR = join(import.meta.dirname, '../../src/data-migrations');
const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__/contract');

/**
 * Lower bound on the number of modules the contract must find. 149 existed on
 * 2026-12-13; migrations are never deleted (the ledger keys on them), so the
 * count only grows. Raise it, never lower it.
 */
const MODULE_FLOOR = 149;

/**
 * A retired word some historical filenames still carry (the ledger keys on
 * them, so they keep it). Spelt in two halves so this file does not put the
 * word back into the tree, the same convention as `__helpers__/load-migration.ts`.
 */
const RETIRED = ['comm', 'erce'].join('');

/**
 * The only modules allowed in the `example` group. `prodGate.ts` refuses every
 * `example` migration in production unconditionally, and that refusal throws
 * for the whole pending batch, wedging every later `required` migration. So a
 * maintenance migration that merely touches example data still belongs to
 * `required`: the group describes the migration, not the data it reaches.
 */
const EXAMPLE_GROUP_MODULES: readonly string[] = [
    '0199-hos2654-laura-vega-editorial-bio',
    '0206-hos-2709-venue-faq-no-phone-number'
];

/**
 * The only modules allowed to declare `destructive: true`, which makes the
 * production gate demand `--allow-destructive`. The list is exact in both
 * directions: dropping the flag from a deleting migration skips the opt-in,
 * and adding it to an insert-only one trains operators to pass a blanket
 * opt-in that also unblocks the genuinely destructive ones.
 */
const DESTRUCTIVE_MODULES: readonly string[] = [
    '0007-remove-legacy-make-webhook-url-setting',
    `0010-remove-panel-admin-from-host-${RETIRED}-owner`,
    '0018-poi-curation-safe-subset',
    '0023-soft-delete-example-data',
    '0038-hos-374-cut-editor-panel-access',
    '0058-purge-seed-example-data',
    `0059-purge-test-and-${RETIRED}-example`,
    '0108-hos1417-retire-old-grouping',
    '0147-hos-2059-catalog-curation',
    '0154-hos-2060-retire-policy-catalog-rows',
    '0155-hos-2061-venue-experience-catalog-curation',
    '0157-hos-2061-towels-per-vertical',
    '0158-hos-2086-unify-family-feature',
    '0215-hos-2766-client-manager-no-user-block'
];

/**
 * The only modules allowed to declare `contentOnly: true`. Their rows have no
 * baseline fixture, so `--baseline-stamp` must run them on a fresh database
 * instead of stamping them applied with their content never created.
 */
const CONTENT_ONLY_MODULES: readonly string[] = [
    '0025-seed-real-blog-posts',
    '0027-add-confirmed-events-entre-rios-2026',
    '0028-add-estimated-events-entre-rios',
    '0041-editorial-author-slug',
    '0042-reattribute-imported-events',
    '0043-editorial-author-avatar',
    '0133-hos-2037-video-link-all-plans',
    '0156-hos-2077-ai-chat-venue-experience-basic-pro',
    '0187-hos-2282-venue-promotions-grant',
    '0188-hos-2398-drop-tourist-keys-from-owner-plans',
    '0191-hos-2589-promotion-keys-grant',
    '0192-hos-2614-spanish-plan-names',
    '0193-hos-2184-ai-assistant-access-grant',
    '0194-hos-2180-featured-listing-venue-experience-grant',
    '0195-hos-2658-ai-translate-venue-experience-grant',
    '0196-hos-2495-listing-photo-limits-grant',
    '0197-hos-2658-venue-experience-translation-meta',
    '0202-hos-2185-whatsapp-assistant-grant',
    '0205-hos-2709-tourist-vip-drop-whatsapp-perk',
    '0207-hos-2783-whatsapp-trial-limit',
    '0208-hos-2033-accommodation-video-upload-grant',
    '0212-hos-2938-advanced-stats-premium-grant',
    '0214-hos-2961-free-tourist-compare',
    '0218-hos-2707-respond-reviews-venue-experience-grant',
    '0219-hos-3065-video-link-all-plans',
    '0220-hos-3066-listing-video-upload-grant',
    '0223-hos-2705-promotions-grant',
    '0225-hos-2730-ai-chat-quota-venue-experience',
    '0226-hos-2729-rich-description-venue-experience-grant',
    '0231-hos-3048-verification-badge-premium-grant',
    '0233-hos-1040-experience-departures-grant',
    '0238-hos-2280-venue-events-grants',
    '0239-hos-3097-translations',
    '0240-hos-3151-stale-facts',
    '0241-hos-2265-advanced-stats-venue-new-version',
    '0242-hos-2943-featured-listing-premium-only',
    '0243-hos-2706-solo-vip-premium-only',
    '0244-hos-2283-venue-reservations-grants',
    '0245-hos-2281-venue-event-notifications-grants',
    '0246-hos-2281-venue-notification-trial-cap',
    '0247-hos-3170-seo-i18n',
    '0250-hos-3088-serp-curated',
    '0257-hos55-unit-trial-limits',
    '0259-hos55-unit-plans-hidden'
];

/**
 * Modules that refuse the converged fake on purpose, with the message they
 * must refuse with. Each one reads a row it cannot work without (a plan, the
 * system user) or validates the row it found, and throws rather than
 * succeeding emptily. The fake answers every list read with no rows and
 * every single-row read with a row that has no columns, so these refusals
 * are the expected outcome. A module that stops refusing fails the contract
 * and must be removed from this list.
 */
const PRECONDITION_REFUSALS: Readonly<Record<string, RegExp>> = {
    '0133-hos-2037-video-link-all-plans': /^Missing plan owner-basico/,
    '0135-hos1867-night-catalog-items': /already exists without the fixture vertical/,
    '0156-hos-2077-ai-chat-venue-experience-basic-pro': /^Missing plan venue\/venue-basico/,
    '0188-hos-2398-drop-tourist-keys-from-owner-plans': /^Missing plan accommodation\/owner-basico/,
    '0242-hos-2943-featured-listing-premium-only': /^Missing plan accommodation\/owner-pro/,
    '0243-hos-2706-solo-vip-premium-only': /^Missing plan accommodation\/owner-basico/,
    '0205-hos-2709-tourist-vip-drop-whatsapp-perk': /^Missing plan tourist\/tourist-vip/,
    '0225-hos-2730-ai-chat-quota-venue-experience': /^Missing plan venue\/venue-basico/,
    '0213-hos-2940-whats-new-template': /^Newsletter seed requires the system user/,
    '0214-hos-2961-free-tourist-compare': /^Missing plan tourist\/floor/,
    '0259-hos55-unit-plans-hidden': /^Missing plan accommodation\/owner-basico/
};

const MIGRATIONS = await loadMigrationSources({ dir: MIGRATIONS_DIR });
const MIGRATION_CASES = MIGRATIONS.map((migration) => [migration.stem, migration] as const);

/**
 * Reads the validated meta of every module, failing loudly on one that does
 * not parse (the shape case names which).
 *
 * @returns Stem → validated meta.
 */
function readAllMeta(): ReadonlyMap<string, ContractMeta> {
    const metaByStem = new Map<string, ContractMeta>();
    for (const migration of MIGRATIONS) {
        const { meta } = collectContractViolations({ migration });
        if (!meta) throw new Error(`${migration.stem} has an invalid meta; see its shape case`);
        metaByStem.set(migration.stem, meta);
    }
    return metaByStem;
}

/**
 * Lists the stems whose meta satisfies a predicate, in filename order.
 *
 * @param input - The predicate over a module's meta.
 * @returns The matching stems.
 */
function stemsWhere(input: { readonly test: (meta: ContractMeta) => boolean }): string[] {
    return [...readAllMeta()].filter(([, meta]) => input.test(meta)).map(([stem]) => stem);
}

/**
 * Narrows a loaded module's `up` export for invocation.
 *
 * @param input - The loaded module.
 * @returns Its `up` function.
 */
function upOf(input: { readonly migration: LoadedMigrationSource }): SeedMigrationModule['up'] {
    const { up } = input.migration.exports;
    if (typeof up !== 'function') throw new Error(`${input.migration.stem} exports no up`);
    return up as SeedMigrationModule['up'];
}

describe('data-migration contract: discovery', () => {
    it('iterates at least the floor of modules', () => {
        expect(MIGRATIONS.length).toBeGreaterThanOrEqual(MODULE_FLOOR);
    });

    it('iterates exactly the modules the runner discovers', async () => {
        const discovered = await discoverMigrationFiles({});

        expect(MIGRATIONS.map(({ stem }) => stem)).toEqual(discovered.map(({ name }) => name));
    });
});

describe('data-migration contract: shape', () => {
    it.each(
        MIGRATION_CASES
    )('%s has a valid meta named after its file, an up, and declares its deletions', (_stem, migration) => {
        expect(collectContractViolations({ migration }).violations).toEqual([]);
    });
});

describe('data-migration contract: frozen classification', () => {
    it('only the listed modules belong to the example group', () => {
        expect(stemsWhere({ test: (meta) => meta.group === 'example' })).toEqual(
            EXAMPLE_GROUP_MODULES
        );
    });

    it('only the listed modules are destructive', () => {
        expect(stemsWhere({ test: (meta) => meta.destructive === true })).toEqual(
            DESTRUCTIVE_MODULES
        );
    });

    it('only the listed modules are content-only', () => {
        expect(stemsWhere({ test: (meta) => meta.contentOnly === true })).toEqual(
            CONTENT_ONLY_MODULES
        );
    });
});

describe('data-migration contract: re-run over a converged database', () => {
    it.each(
        MIGRATION_CASES
    )('%s is stable when there is nothing left to do', async (stem, migration) => {
        const up = upOf({ migration });
        const { ctx, calls } = createConvergedDatabaseFake();
        const refusal = PRECONDITION_REFUSALS[stem];

        if (refusal) {
            await expect(up(ctx)).rejects.toThrow(refusal);
            await expect(up(ctx)).rejects.toThrow(refusal);
            return;
        }

        const first = await up(ctx);
        const firstCalls = calls();
        const second = await up(ctx);
        const secondCalls = calls().slice(firstCalls.length);

        expect(second).toEqual(first);
        expect(secondCalls).toEqual(firstCalls);
    });
});

describe('data-migration contract: rejects malformed modules', () => {
    const fixturesByStem = new Map<string, LoadedMigrationSource>();

    const violationsOf = async (stem: string): Promise<readonly string[]> => {
        if (fixturesByStem.size === 0) {
            for (const fixture of await loadMigrationSources({ dir: FIXTURES_DIR })) {
                fixturesByStem.set(fixture.stem, fixture);
            }
        }
        const migration = fixturesByStem.get(stem);
        if (!migration) throw new Error(`fixture ${stem} not found in ${FIXTURES_DIR}`);
        return collectContractViolations({ migration }).violations;
    };

    it('rejects an unknown group and a misspelt flag', async () => {
        const violations = await violationsOf('0001-malformed-meta');

        expect(violations).toEqual([
            expect.stringMatching(/^meta\.group:/),
            expect.stringMatching(/^meta\.\(root\): .*destrucitve/)
        ]);
    });

    it('rejects a name that is not the filename stem', async () => {
        expect(await violationsOf('0002-name-mismatch')).toEqual([
            "meta.name '0002-renamed-without-the-file' does not match the filename stem '0002-name-mismatch'"
        ]);
    });

    it('rejects a module that deletes rows without declaring it destructive', async () => {
        expect(await violationsOf('0003-undeclared-delete')).toEqual([
            expect.stringMatching(/does not declare destructive: true$/)
        ]);
    });

    it('rejects a required column spelt as the Drizzle property', async () => {
        expect(await violationsOf('0004-camel-case-required-column')).toEqual([
            expect.stringMatching(/^meta\.requiresColumns\.0\.column:/)
        ]);
    });

    it('rejects a module without an up export', async () => {
        expect(await violationsOf('0005-missing-up')).toEqual(['does not export an `up` function']);
    });

    it('accepts a module that follows every rule', async () => {
        expect(await violationsOf('0006-compliant')).toEqual([]);
    });
});
