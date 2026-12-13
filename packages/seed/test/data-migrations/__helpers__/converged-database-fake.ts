/**
 * An in-memory stand-in for a database on which a data-migration has nothing
 * left to do (HOS-2807 T-6.4).
 *
 * Every read answers "no rows" and every write answers "nothing changed", in
 * every shape the migrations consume: an awaited query builder resolves to an
 * empty array that also carries `rows: []` and `rowCount: 0` (the shape
 * `db.execute(sql…)` returns) plus `items: []` / `total: 0` (the shape the
 * `@repo/db` model list methods return).
 *
 * It is the state a migration finds on its second run, once its first run has
 * converged: a re-run that throws there, or that reports a different result on
 * its third pass than on its second, is not safe to re-run. That is the
 * property `contract.test.ts` checks for every module.
 *
 * It is deliberately NOT a database simulation. It keeps no state between
 * calls, so it cannot prove that a first run's writes make the second run a
 * no-op; the per-migration tests that wire a stateful fake prove that, for the
 * migrations that need it.
 *
 * @module test/data-migrations/__helpers__/converged-database-fake
 */

import { RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { SeedMigrationCtx } from '../../../src/data-migrations/types.js';

/** The super-admin actor the runner's context factory would bootstrap. */
const CONVERGED_FAKE_ACTOR: Actor = {
    id: '00000000-0000-4000-8000-000000002807',
    role: RoleEnum.SUPER_ADMIN,
    permissions: []
};

/** The value every awaited query, model or service call resolves to. */
export interface ConvergedQueryResult extends Array<never> {
    /** `db.execute(sql…)` row list. */
    readonly rows: readonly never[];
    /** `db.execute(sql…)` affected-row count. */
    readonly rowCount: 0;
    /** `@repo/db` paginated list rows. */
    readonly items: readonly never[];
    /** `@repo/db` paginated list total. */
    readonly total: 0;
}

/** Output of {@link createConvergedDatabaseFake}. */
export interface ConvergedDatabaseFake {
    /** A full migration context whose every binding is the converged fake. */
    readonly ctx: SeedMigrationCtx;
    /**
     * The access path of every call made through the context, in order, for
     * example `db.insert().values().onConflictDoNothing().returning()`.
     * Arguments are not recorded: a `sql` template object has no stable
     * string form.
     */
    readonly calls: () => readonly string[];
}

/**
 * Builds the empty result an awaited call resolves to.
 *
 * @returns A fresh {@link ConvergedQueryResult}.
 */
function buildConvergedResult(): ConvergedQueryResult {
    return Object.assign([] as never[], {
        rows: [] as const,
        rowCount: 0 as const,
        items: [] as const,
        total: 0 as const
    });
}

/** The one method the fake runs instead of chaining: its callback is the migration body. */
const TRANSACTION_METHOD = 'transaction';

/**
 * Builds a migration context backed by a database where nothing matches.
 *
 * Every property read returns another chainable node; every call and every
 * `new` returns another chainable node; awaiting a node resolves to a
 * {@link ConvergedQueryResult}. `db.transaction(cb)` runs `cb` against the
 * same fake, so a migration's transactional body is exercised too.
 *
 * @returns The context plus the recorded call log.
 *
 * @example
 * ```ts
 * const { ctx, calls } = createConvergedDatabaseFake();
 * await migration.up(ctx);
 * expect(calls()).toContain('db.insert().values().onConflictDoNothing().returning()');
 * ```
 */
export function createConvergedDatabaseFake(): ConvergedDatabaseFake {
    const log: string[] = [];

    const node = (path: string): unknown => {
        const target = function convergedNode(): void {};
        return new Proxy(target, {
            get(_target, property) {
                if (property === 'then') {
                    return (resolve: (value: ConvergedQueryResult) => void): void => {
                        log.push(path);
                        resolve(buildConvergedResult());
                    };
                }
                if (typeof property === 'symbol') {
                    return undefined;
                }
                if (property === TRANSACTION_METHOD) {
                    return async (callback: (tx: unknown) => Promise<unknown>) => {
                        log.push(`${path}.transaction()`);
                        return callback(node(path));
                    };
                }
                return node(`${path}.${property}`);
            },
            apply() {
                return node(`${path}()`);
            },
            construct() {
                return node(`new ${path}()`) as object;
            }
        });
    };

    const ctx = {
        db: node('db'),
        actor: CONVERGED_FAKE_ACTOR,
        models: node('models'),
        services: node('services'),
        helpers: node('helpers')
    } as unknown as SeedMigrationCtx;

    return { ctx, calls: () => [...log] };
}
