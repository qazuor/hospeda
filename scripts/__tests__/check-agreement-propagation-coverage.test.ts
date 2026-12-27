/**
 * @fileoverview GUARD (HOS-3594, AC-6.6, AC-6.8): every writer of a payer's state propagates and
 * every class selector has a decision. Each fixture plants the same fault in another shape, and
 * the accepted shapes are the controls. The blind spots are in the header of the guard.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { INVENTORY_PATH } from '../agreement-propagation-inventory';
import { MIN_SCANNED_FILES, run } from '../check-agreement-propagation-coverage';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';
import { plantTree, removePlantedTrees } from './helpers/planted-tree';

afterEach(removePlantedTrees);

const DIR = 'packages/service-core/src/services/billing';
const FILE = `${DIR}/zz-planted.ts`;
const CALLER = `${DIR}/zz-caller.ts`;
const SCHEMA = 'packages/db/src/schemas/vertical/zz.dbschema.ts';

type Files = Readonly<Record<string, string>>;
const EMPTY = { propagators: [], writers: [], selectors: [] };
const at = (symbol: string, decision: string, extra: object = {}) => ({
    file: FILE,
    symbol,
    sites: 1,
    decision,
    reason: 'test',
    ...extra
});

function check(files: string | Files, inventory: object = {}) {
    return run({
        root: plantTree(typeof files === 'string' ? { [FILE]: files } : files),
        inventory: { ...EMPTY, ...inventory },
        minScannedFiles: 1
    });
}

const WRITES =
    'export async function f(tx: Tx) { await tx.update(subscriptions).set({ status: "SUSPENDED" }); }';
const PROPAGATES = WRITES.replace(/ }$/, ' await propagatePayerTransition({ tx }); }');
const SELECTS =
    'export const f = () => db.select().from(subscriptions).where(eq(subscriptions.class, "PRINCIPAL"));';

describe('check-agreement-propagation-coverage', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:agreement-propagation-coverage' }))(
        'accepts the repository tree',
        { timeout: 120_000 },
        () => {
            const result = run();
            expect(result.output).toContain('OK: ');
            expect(result.exitCode).toBe(0);
        }
    );

    it.each([
        ['a plain write', WRITES],
        [
            'a write split over lines',
            'export async function f(tx: Tx) {\n await tx\n  .update(\n   subscriptions\n  )\n  .set({\n   status:\n    "SUSPENDED"\n  });\n}'
        ],
        [
            'an import alias of the table',
            'import { subscriptions as rows } from "@repo/db";\nexport async function f(tx: Tx) { await tx.update(rows).set({ serviceEndsAt: now }); }'
        ],
        [
            'the table read from the package object',
            'export async function f(tx: Tx) { const { subscriptions: rows } = dbPkg; await tx.update(rows).set({ status: "ENDED" }); }'
        ],
        [
            'a spread that holds the state',
            'export async function f(tx: Tx) { await tx.update(subscriptions).set({ updatedAt: now, ...(gone ? { status: "ENDED" } : {}) }); }'
        ],
        [
            'values that cannot be read',
            'export async function f(tx: Tx, values: Values) { await tx.update(subscriptions).set(values); }'
        ],
        [
            'an update without its set',
            'export async function f(tx: Tx) { const query = tx.update(subscriptions); await query.set(x); }'
        ],
        [
            'an upsert',
            'export async function f(tx: Tx) { await tx.insert(subscriptions).values(v).onConflictDoUpdate({ target: t, set: { status: "ACTIVE" } }); }'
        ],
        [
            'raw SQL',
            "export async function f(tx: Tx) { await tx.execute(sql`UPDATE subscription SET status = 'ENDED' WHERE id = ${id}`); }"
        ],
        [
            'raw SQL on the table object',
            'export async function f(tx: Tx) { await tx.execute(sql`update ${subscriptions} set service_ends_at = now()`); }'
        ]
    ])('rejects %s without a decision', (_shape, source) => {
        const result = check(source);
        expect(result.exitCode).toBe(1);
        expect(result.output).toMatch(/ f writes status or service_ends_at without a decision/);
    });

    it('follows the table through a renaming re-export', () => {
        const result = check({
            [`${DIR}/zz-barrel.ts`]: 'export { subscriptions as commitments } from "@repo/db";',
            [FILE]: 'import { commitments } from "./zz-barrel.js";\nexport async function f(tx: Tx) { await tx.update(commitments).set({ status: "ENDED" }); }'
        });
        expect(result.output).toContain(`${FILE}:2 f writes status`);
    });

    it.each([
        [
            'another column',
            'export const f = () => tx.update(subscriptions).set({ updatedAt: now });'
        ],
        [
            'another table',
            'export const f = () => tx.update(payments).set({ status: "CREDITED" });'
        ],
        [
            'the class as a selected field',
            'export const f = () => db.select({ class: subscriptions.class }).from(subscriptions);'
        ]
    ])('accepts %s', (_shape, source) => {
        expect(check(source).output).toContain('OK: 0 writer(s) and 0 selector(s)');
    });

    it.each([
        ['a filter', SELECTS],
        [
            'a drizzle alias',
            'export const f = () => { const p = alias(subscriptions, "p"); return db.select().from(p).where(inArray(p.class, kinds)); };'
        ],
        ['a comparison', 'export const f = (row: Row) => row.class !== "PRINCIPAL";'],
        [
            'a comparison with a constant',
            'const KIND = "PRINCIPAL" as const;\nexport const f = (row: Row) => row.class === KIND;'
        ],
        [
            'a destructured class',
            'export const f = ({ class: kind }: Row) => kind === "PRINCIPAL";'
        ],
        [
            'a switch',
            'export const f = (row: Row) => { switch (row.class) { case "PRINCIPAL": return 1; } };'
        ],
        ['a list', 'export const f = (row: Row) => ["PRINCIPAL"].includes(row.class);'],
        [
            'raw SQL',
            "export const f = () => sql`select 1 from subscription s where s.class = 'PRINCIPAL'`;"
        ]
    ])('rejects %s by class without a decision', (_shape, source) => {
        const result = check(source);
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(' f selects by class without a decision');
    });

    it('rejects a second site in a decided function, and a new file that repeats it', () => {
        const selectors = [at('f', 'PER_USER_VERTICAL_READ')];
        expect(check(SELECTS, { selectors }).exitCode).toBe(0);
        const twice = SELECTS.replace(/\)\);$/, ', eq(subscriptions.class, "ACUERDO")));');
        expect(check(twice, { selectors }).output).toContain(
            'in 2 place(s), the inventory decided 1'
        );
        expect(check({ [FILE]: SELECTS, [CALLER]: SELECTS }, { selectors }).output).toContain(
            `${CALLER}:1 f selects by class without a decision`
        );
    });

    it('rejects a decided function that was renamed', () => {
        const result = check(WRITES.replace('function f', 'function g'), {
            writers: [at('f', 'REALIGNS_CHILDREN')]
        });
        expect(result.output).toContain(`${FILE}: stale entry, f no longer writes`);
        expect(result.output).toContain(' g writes status or service_ends_at without a decision');
    });

    describe('PROPAGATES', () => {
        const writers = [at('f', 'PROPAGATES')];
        const call = (body: string) =>
            `import { f } from "./zz-planted.js";\nexport async function act(tx: Tx) { ${body} }`;

        it('accepts a writer that propagates, also under an import alias', () => {
            expect(check(PROPAGATES, { writers }).exitCode).toBe(0);
            const aliased = `import { propagatePayerTransition as move } from "./p.js";\n${PROPAGATES.replace('propagatePayerTransition(', 'move(')}`;
            expect(check(aliased, { writers }).exitCode).toBe(0);
        });

        it('rejects a writer that dropped its propagation, and one that only names it', () => {
            expect(check(WRITES, { writers }).output).toContain(
                'f does not propagate and nobody calls it'
            );
            const named = PROPAGATES.replace(
                'await propagatePayerTransition({ tx });',
                '/* propagatePayerTransition(tx) */ log("propagatePayerTransition");'
            );
            expect(check(named, { writers }).exitCode).toBe(1);
        });

        it('rejects a propagation that was renamed away', () => {
            const renamed = PROPAGATES.replace('propagatePayerTransition', 'moveChildren');
            expect(check(renamed, { writers }).exitCode).toBe(1);
        });

        it('asks every caller when the writer leaves it to them', () => {
            const good = call('await f(tx); await propagatePayerTransition({ tx });');
            expect(check({ [FILE]: WRITES, [CALLER]: good }, { writers }).exitCode).toBe(0);
            const bad = check({ [FILE]: WRITES, [CALLER]: call('await f(tx);') }, { writers });
            expect(bad.exitCode).toBe(1);
            expect(bad.output).toContain(`${CALLER}:2 act calls f, which writes a payer's state`);
        });

        it('sees a caller that renames the import, hands the writer on or runs at module level', () => {
            for (const source of [
                'import { f as write } from "./zz-planted.js";\nexport async function act(tx: Tx) { await write(tx); }',
                call('await run(f);'),
                'import { f } from "./zz-planted.js";\nexport const acts = { f: f };\nexport const other = () => propagatePayerTransition({});'
            ])
                expect(check({ [FILE]: WRITES, [CALLER]: source }, { writers }).output).toContain(
                    "which writes a payer's state"
                );
        });

        it('takes an excused caller, and rejects the excuse once it is stale or needless', () => {
            const excused = [
                at('f', 'PROPAGATES', {
                    callersWithoutPayer: [{ file: CALLER, symbol: 'act', reason: 'test' }]
                })
            ];
            const files = (source: string) => ({ [FILE]: WRITES, [CALLER]: source });
            expect(check(files(call('await f(tx);')), { writers: excused }).exitCode).toBe(0);
            expect(
                check(files(call('await f(tx); await propagatePayerTransition({ tx });')), {
                    writers: excused
                }).output
            ).toContain('drop its excuse');
            expect(
                check(files(call('await f(tx);').replace('act', 'other')), { writers: excused })
                    .output
            ).toContain('stale caller of f');
            expect(check(files(PROPAGATES), { writers: excused }).exitCode).toBe(1);
        });

        it('accepts a declared propagator only while it propagates', () => {
            const propagators = [{ file: CALLER, symbol: 'end' }];
            const writer = WRITES.replace(/ }$/, ' await end(tx); }');
            const helper = (body: string) => `export async function end(tx: Tx) { ${body} }`;
            const files = (body: string) => ({ [FILE]: writer, [CALLER]: helper(body) });
            expect(
                check(files('await propagatePayerTransition({ tx });'), { writers, propagators })
                    .exitCode
            ).toBe(0);
            expect(check(files(''), { writers, propagators }).output).toContain(
                'propagator end does not call propagatePayerTransition'
            );
        });
    });

    describe('evidence', () => {
        const source = (condition: string) =>
            `export function f(row: Row) {\n if (${condition}) return;\n tx.update(subscriptions).set({ status: "ENDED" });\n}`;
        const guard = 'row.paymentMethod === "AGREEMENT"';
        const refuses = (evidence: object) => ({
            writers: [at('f', 'REFUSES', { evidence: [evidence] })]
        });

        it('holds while the condition is in the function, however it is formatted', () => {
            expect(check(source(guard), refuses({ code: guard })).exitCode).toBe(0);
            expect(
                check(source(guard.replace(' === ', '\n ===\n ')), refuses({ code: guard }))
                    .exitCode
            ).toBe(0);
        });

        it('fails once the condition is gone, commented out or moved to another function', () => {
            for (const text of [
                source('row.gone'),
                source(`row.gone /* ${guard} */`),
                source('row.gone').replace(' tx.', ` /** ${guard} */\n tx.`),
                `${source('row.gone')}\nexport const g = (row: Row) => ${guard};`
            ])
                expect(check(text, refuses({ code: guard })).output).toContain(
                    'REFUSES of f rests on code that is gone'
                );
        });

        it('reads evidence in a schema and in a SQL file, which are not scanned', () => {
            const sqlFile = 'packages/db/src/migrations/extras/zz.sql';
            const files = {
                [FILE]: source('row.gone'),
                [SCHEMA]: 'export const t = check("x", sql`payer IS NULL`);',
                [sqlFile]: "-- old rule\nRAISE EXCEPTION 'no link';"
            };
            expect(check(files, refuses({ file: SCHEMA, code: 'payer IS NULL' })).exitCode).toBe(0);
            expect(check(files, refuses({ file: SCHEMA, code: 'payer = 1' })).exitCode).toBe(1);
            expect(check(files, refuses({ file: sqlFile, code: "'no link'" })).exitCode).toBe(0);
            expect(check(files, refuses({ file: sqlFile, code: 'old rule' })).exitCode).toBe(1);
            expect(check(files, refuses({ file: `${SCHEMA}x`, code: 'payer' })).exitCode).toBe(1);
        });

        it('is required for a condition, unless the entry names the phase it awaits', () => {
            const text = source('row.gone');
            expect(check(text, { writers: [at('f', 'REFUSES')] }).output).toContain(
                'needs evidence'
            );
            expect(
                check(text, { writers: [at('f', 'INVENTORIED', { awaits: 'phase 4b' })] }).output
            ).toContain('1 awaiting a later phase');
        });
    });

    it('rejects an unknown decision, an empty reason and a repeated entry', () => {
        const entry = at('f', 'REALIGNS_CHILDREN');
        expect(check(WRITES, { writers: [entry] }).exitCode).toBe(0);
        expect(check(WRITES, { writers: [{ ...entry, decision: 'IGNORED' }] }).exitCode).toBe(1);
        expect(check(WRITES, { writers: [{ ...entry, reason: ' ' }] }).exitCode).toBe(1);
        expect(check(WRITES, { writers: [entry, entry] }).output).toContain('writers repeats');
    });

    it('fails when it scans nothing, even if asked for no minimum', () => {
        const result = run({ root: plantTree({}), inventory: EMPTY, minScannedFiles: 0 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('only 0 file(s) scanned');
    });

    it('applies its floor by default, and needs the checked-in inventory', () => {
        const root = plantTree({ [FILE]: 'export const x = 1;' });
        expect(run({ root, inventory: EMPTY }).output).toContain(
            `expected at least ${MIN_SCANNED_FILES}`
        );
        expect(run({ root, minScannedFiles: 1 }).output).toContain(
            `${INVENTORY_PATH}: cannot read`
        );
    });
});
