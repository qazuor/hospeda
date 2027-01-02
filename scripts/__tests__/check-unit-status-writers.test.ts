/** HOS-4480 (HOS-55) — only one place changes the status of a unit. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DOORS, findStatusWrites, run, WRITER_FILE } from '../check-unit-status-writers';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const FILE = 'packages/service-core/src/services/accommodation-unit/other.ts';
const IMPORT =
    "import { AccommodationUnitModel, accommodationUnitModel, accommodationUnits } from '@repo/db';\n";
const WRITE = `${IMPORT}tx.update(accommodationUnits).set({ status });\n`;

const [API_PORT, SEED_PORT] = DOORS.setStatuses as readonly [string, string];
const [RULES_FILE] = DOORS.writeUnitStatuses as readonly [string];

/** A tree that passes: the writer and its doors. */
const CLEAN: Readonly<Record<string, string>> = {
    [WRITER_FILE]: WRITE,
    [API_PORT]: 'accommodationUnitModel.setStatuses(input);',
    [SEED_PORT]: 'accommodationUnitModel.setStatuses(input);',
    [RULES_FILE]: 'args.tx.writeUnitStatuses(input);'
};

const tempDirs: string[] = [];
afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The rule and line of each finding in a file that starts with the import (line 1). */
function rules(body: string): readonly string[] {
    return findStatusWrites({ file: FILE, source: IMPORT + body }).map(
        ({ rule, line }) => `${rule}:${line}`
    );
}

function check(files: Readonly<Record<string, string>>) {
    const root = mkdtempSync(path.join(tmpdir(), 'hos-4480-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, source] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), source);
    }
    return run({ root });
}

describe('writes of the status', () => {
    it.each([
        ['drizzle', "tx.update(accommodationUnits).set({ status: 'PUBLISHED' });"],
        ['drizzle', 'tx.update(accommodationUnits).set({ status });'],
        ['drizzle', "tx.update(accommodationUnits).set({ status: 'DRAFT', storedAt: null });"],
        ['drizzle', "tx.update(accommodationUnits).set({ status: 'DRAFT', deletedAt: null });"],
        ['drizzle', "tx.update(accommodationUnits).set({ status: 'STORED', deletedAt: now });"],
        ['drizzle', 'const patch = { status }; tx.update(accommodationUnits).set({ ...patch });'],
        ['drizzle', 'tx.update(accommodationUnits).set(input.patch);'],
        ['insert', "tx.insert(accommodationUnits).values({ name, status: 'PUBLISHED' });"],
        [
            'insert',
            'tx.insert(accommodationUnits).values(names.map((name) => ({ name, status })));'
        ],
        [
            'insert',
            "const row = { status: 'STORED' }; tx.insert(accommodationUnits).values([row]);"
        ],
        ['model', "accommodationUnitModel.update({ id }, { status: 'PUBLISHED' }, tx);"],
        ['model', "accommodationUnitModel.updateById(id, { status: 'DRAFT' });"],
        ['model', "new AccommodationUnitModel().create({ name, status: 'PUBLISHED' });"],
        ['sql', "'UPDATE accommodation_unit SET stored_at = NULL, status = $1';"],
        ['sql', ['sql`UPDATE $', "{accommodationUnits} SET status = 'DRAFT'`;"].join('')],
        ['door', 'accommodationUnitModel.setStatuses(input);'],
        ['door', 'const write = tx.writeUnitStatuses;']
    ])('%s finds: %s', (rule, body) => {
        expect(rules(body)).toEqual([`${rule}:2`]);
    });

    it.each([
        ['another column', 'tx.update(accommodationUnits).set({ outOfService: true });'],
        ['another table', "tx.update(accommodationUnitGroups).set({ status: 'X' });"],
        ['a deletion', "tx.update(accommodationUnits).set({ status: 'DRAFT', deletedAt: now });"],
        [
            'a deletion with the model',
            "accommodationUnitModel.update({ id }, { deletedAt: at, status: 'DRAFT' });"
        ],
        ['a creation without status', 'tx.insert(accommodationUnits).values(rows);'],
        ['a draft', "accommodationUnitModel.create({ name, status: 'DRAFT' });"],
        ['a filter by status', "accommodationUnitModel.update({ status: 'DRAFT' }, { name });"],
        ['another model', "bookingModel.update({ id }, { status: 'PUBLISHED' });"],
        ['the groups in SQL', "'UPDATE accommodation_unit_group SET status = 1';"],
        ['a read', "'SELECT status FROM accommodation_unit WHERE status = $1';"]
    ])('does not find %s', (_case, body) => {
        expect(rules(body)).toEqual([]);
    });
});

describe('the tree', () => {
    it('accepts the writer and its doors', () => {
        expect(check(CLEAN).exitCode).toBe(0);
    });

    it('rejects another writer and says where it is', () => {
        const { exitCode, output } = check({ ...CLEAN, [FILE]: WRITE });
        expect(exitCode).toBe(1);
        expect(output).toContain(`FAIL (drizzle) ${FILE}:2`);
    });

    it('rejects a door used from another file, even from the one of the other door', () => {
        const { output } = check({
            ...CLEAN,
            [API_PORT]: 'm.setStatuses(a); tx.writeUnitStatuses(a);'
        });
        expect(output).toContain(`FAIL (door) ${API_PORT}:1 writeUnitStatuses`);
    });

    it('rejects a second write in the model, and a model that no longer writes', () => {
        expect(check({ ...CLEAN, [WRITER_FILE]: WRITE + WRITE }).output).toContain('does 2');
        expect(check({ ...CLEAN, [WRITER_FILE]: IMPORT }).output).toContain('does 0');
    });

    it('rejects a door nobody uses', () => {
        const { output } = check({ ...CLEAN, [RULES_FILE]: '' });
        expect(output).toContain('no longer uses writeUnitStatuses');
        // Each listed file has to use its door, not just one of them.
        expect(check({ ...CLEAN, [SEED_PORT]: '' }).output).toContain(
            `FAIL (door) ${SEED_PORT} no longer uses setStatuses`
        );
    });

    it('rejects an empty tree', () => {
        expect(check({})).toEqual({
            exitCode: 1,
            output: 'FAIL unit-status-writers: scanned no file'
        });
    });

    it('does not look at tests', () => {
        const test = FILE.replace('.ts', '.test.ts');
        expect(check({ ...CLEAN, [test]: WRITE }).exitCode).toBe(0);
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:unit-status-writers' }))(
        'is green over the repository',
        () => {
            const { exitCode, output } = run();
            expect(output).toContain('OK unit-status-writers');
            expect(exitCode).toBe(0);
        }
    );
});
