import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../check-transition-guards-disjoint';
import {
    CATALOG_PATH,
    CORPUS_PATH,
    guardsDisjoint,
    loadCorpus,
    parseCatalog,
    sharedPairs,
    type TransitionCorpus,
    type TransitionRow
} from '../transition-corpus';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MACHINES = ['trial', 'publication', 'partner_application'];
const dirs: string[] = [];
afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempTree(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'transition-corpus-'));
    dirs.push(root);
    for (const file of [CORPUS_PATH, CATALOG_PATH]) {
        const target = path.join(root, file);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, readFileSync(path.join(ROOT, file), 'utf8'));
    }
    return root;
}
function read(root: string): TransitionCorpus {
    return JSON.parse(readFileSync(path.join(root, CORPUS_PATH), 'utf8')) as TransitionCorpus;
}
function save(root: string, corpus: TransitionCorpus): void {
    writeFileSync(path.join(root, CORPUS_PATH), JSON.stringify(corpus, null, 2));
}

describe('TEST:V4:16 - G-R4 over the declared tables, broken on purpose', () => {
    it('counts exactly the four shared pairs across all ten machines', () => {
        const result = run();
        expect(result.exitCode).toBe(0);
        expect(result.output).toContain('TRANS:V:T1/TRANS:V:T6');
        expect(result.output).toContain('TRANS:B:S5/TRANS:B:S19');
        expect(result.output).toContain('TRANS:B:S7/TRANS:B:S19');
        expect(result.output).toContain('TRANS:V:PB11/TRANS:V:PB13');
        expect(result.output).toContain('count 4');
    });
    it('rejects S5 after its succession discriminator is removed', () => {
        const root = tempTree();
        const corpus = read(root);
        const row = corpus.transitions.find((item) => item.id === 'TRANS:B:S5') as {
            guard: Readonly<Record<string, boolean>>;
        };
        row.guard = {};
        save(root, corpus);
        const result = run({ root });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('TRANS:B:S5/TRANS:B:S19');
    });
    it('counts only the two shared vertical pairs and names their disjoint guards', () => {
        const result = run({ machines: MACHINES });
        expect(result.exitCode).toBe(0);
        expect(result.output).toContain('TRANS:V:T1/TRANS:V:T6');
        expect(result.output).toContain('TRANS:V:PB11/TRANS:V:PB13');
        expect(result.output.match(/shared pairs:/)?.[0]).toBe('shared pairs:');
        expect(result.output).not.toContain('TRANS:V:PB2/TRANS:V:PB3');
    });
    it('detects the specification mutation in memory against T1', () => {
        const corpus = loadCorpus({ root: ROOT });
        const row: TransitionRow = {
            ...corpus.transitions[0]!,
            id: 'TRANS:V:MUTATION',
            from: ['PRE_TRIAL'],
            events: ['activation_event'],
            to: 'TRIAL_ACTIVE',
            guard: {},
            reads: [],
            inputs: [],
            writes: []
        };
        const mutated = { ...corpus, transitions: [...corpus.transitions, row] };
        const pair = sharedPairs({ corpus: mutated }).find(
            (item) => item.machine === 'trial' && item.event === 'activation_event'
        );
        expect(pair).toBeDefined();
        expect(
            pair!.rows.some(
                (candidate) =>
                    candidate.id === 'TRANS:V:T1' &&
                    !guardsDisjoint({ a: candidate.guard, b: row.guard })
            )
        ).toBe(true);
    });
    it('run rejects T6 after its covered discriminator is removed', () => {
        const root = tempTree();
        const corpus = read(root);
        (
            corpus.transitions.find((row) => row.id === 'TRANS:V:T6') as {
                guard: Readonly<Record<string, boolean>>;
            }
        ).guard = { converting_title: true };
        save(root, corpus);
        const result = run({ root, machines: MACHINES });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('TRANS:V:T1/TRANS:V:T6');
    });
    it('compares boolean and string-set guard values', () => {
        const guard = (value: boolean | string | readonly string[]) => ({ covered: value });
        const dummy = {
            id: 'a',
            machine: 'trial',
            from: ['PRE_TRIAL'],
            events: ['activation_event'],
            to: 'TRIAL_ACTIVE',
            guard: {},
            reads: [],
            inputs: [],
            writes: []
        } as TransitionRow;
        expect(guardsDisjoint({ a: guard(false), b: guard(true) })).toBe(true);
        expect(guardsDisjoint({ a: guard(true), b: guard(true) })).toBe(false);
        expect(guardsDisjoint({ a: { a: false }, b: { b: true } })).toBe(false);
        expect(guardsDisjoint({ a: guard('DRAFT'), b: guard(['DRAFT', 'PUBLISHED']) })).toBe(false);
        expect(guardsDisjoint({ a: guard(['DRAFT']), b: guard(['PUBLISHED']) })).toBe(true);
        const noRow = { ...dummy, id: 'no-row', from: ['*NO_ROW'] };
        const any = { ...dummy, id: 'any', from: ['*ANY'] };
        const concrete = { ...dummy, id: 'concrete' };
        expect(sharedPairs({ corpus: { machines: {}, transitions: [any, concrete] } }).length).toBe(
            1
        );
        expect(
            sharedPairs({ corpus: { machines: {}, transitions: [noRow, concrete] } }).length
        ).toBe(0);
    });
});

/** HOS-3600: the child transitions, transcribed from the HOS-2211 spec, not from the corpus. */
const CHILD_TRANSITIONS: readonly (readonly [string, readonly string[], readonly string[]])[] = [
    ['TRANS:B:S42', ['PENDING_AUTHORIZATION'], ['ACTIVE']],
    ['TRANS:B:S43', ['PENDING_AUTHORIZATION'], ['ABANDONED']],
    ['TRANS:B:S44', ['PENDING_AUTHORIZATION', 'ACTIVE'], ['CHARGE_DECLINED']],
    ['TRANS:B:S45', ['ACTIVE'], ['GRACE_PERIOD']],
    ['TRANS:B:S46', ['GRACE_PERIOD'], ['ACTIVE']],
    ['TRANS:B:S47', ['ACTIVE', 'GRACE_PERIOD'], ['SUSPENDED']],
    ['TRANS:B:S48', ['SUSPENDED'], ['ACTIVE', 'CANCEL_SCHEDULED']],
    ['TRANS:B:S49', ['ACTIVE'], ['CANCEL_SCHEDULED']],
    ['TRANS:B:S50', ['*LIVE_PRINCIPAL'], ['CANCELLED']],
    ['TRANS:B:S51', ['CANCEL_SCHEDULED'], ['CANCEL_SCHEDULED']]
];

describe('HOS-3600 the agreement transitions in the official catalog', () => {
    const corpus = loadCorpus({ root: ROOT });
    const catalog = parseCatalog({ root: ROOT });
    const source = readFileSync(path.join(ROOT, CATALOG_PATH), 'utf8');

    it('declares S42 to S51 in order, with the origins and destinations of the spec', () => {
        const rows = corpus.transitions
            .filter((row) => row.events.some((event) => event.startsWith('agreement_payer_')))
            .map((row) => [row.id, row.from, row.to]);

        expect(rows).toEqual(CHILD_TRANSITIONS);
        expect(
            catalog.map((row) => row.id).filter((id) => /^TRANS:B:S(?:4[2-9]|5[01])$/.test(id))
        ).toEqual(CHILD_TRANSITIONS.map(([id]) => id));
    });

    it('says the trigger class and the phase of each child transition', () => {
        for (const [id] of CHILD_TRANSITIONS) {
            const start = source.indexOf(`### \`${id}\``);
            const entry = source.slice(start, source.indexOf('\nOrigen:', start));
            expect(entry, id).toMatch(/^- \*\*clase de disparador\*\*: .*(?:evento|reloj)/m);
            expect(entry, id).toMatch(/^- \*\*fase que la implementa\*\*: \d/m);
        }
    });

    it('leaves S52 and S53 out until their code exists (phase 4)', () => {
        for (const id of ['TRANS:B:S52', 'TRANS:B:S53']) {
            expect(corpus.transitions.map((row) => row.id)).not.toContain(id);
            expect(catalog.map((row) => row.id)).not.toContain(id);
        }
    });

    it('documents AG1 to AG4 and AV1 to AV9 with their phase, outside the corpus', () => {
        const start = source.indexOf('## Acuerdo comercial (HOS-2211)');
        const section = source.slice(start, source.indexOf('\n## ', start + 1));
        const rows = [
            ...section.matchAll(/^\| `(A[GV]\d)` \| ([^|]+) \| ([^|]+) \| [^|]+ \| (\d[^|]*) \|$/gm)
        ].map(([, id, from, to]) => [id, from, to]);

        expect(start).toBeGreaterThan(0);
        expect(rows).toEqual([
            ['AG1', '*(sin fila)*', '`OFFERED`'],
            ['AG2', '`OFFERED`', '`ACTIVE`'],
            ['AG3', '`OFFERED`', '`WITHDRAWN`'],
            ['AG4', '`ACTIVE`', '`ENDED`'],
            ['AV1', '*(sin fila)*', '`OFFERED`'],
            ['AV2', '*(sin fila)*', '`APPLYING`'],
            ['AV3', '`OFFERED`', '`ACTIVE`'],
            ['AV4', '`APPLYING`', '`ACTIVE`'],
            ['AV5', '`ACTIVE`', '`SUPERSEDED`'],
            ['AV6', '`OFFERED`', '`WITHDRAWN`'],
            ['AV7', '`APPLYING`', '`FAILED`'],
            ['AV8', '`ACTIVE`', '`ENDED`'],
            ['AV9', '*(sin fila)*', '`ACTIVE`']
        ]);
        expect(Object.keys(corpus.machines)).not.toContain('agreement');
    });
});
