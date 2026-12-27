/** HOS-4478 (HOS-55, I-10) — only one place writes what a complex or hotel derives from its units. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    findDerivedWrites,
    run,
    WRITER_EXCEPTIONS,
    type WriterException
} from '../check-unit-derived-writers';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const FILE = 'packages/service-core/src/services/accommodation/other.ts';
const IMPORT =
    "import { AccommodationModel, accommodationModel, accommodations } from '@repo/db';\n";

const tempDirs: string[] = [];
afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The rule and line of each write in a file that starts with the import (line 1). */
function rules(body: string): readonly string[] {
    return findDerivedWrites({ file: FILE, source: IMPORT + body }).map(
        ({ rule, line }) => `${rule}:${line}`
    );
}

/** A `sql` template: a text, an expression interpolated after it, and the rest. */
function sqlTag(before: string, expression: string, after: string): string {
    return `sql\`${before}\${${expression}}${after}\`;`;
}

function check(
    files: Readonly<Record<string, string>>,
    exceptions: readonly WriterException[] = []
) {
    const root = mkdtempSync(path.join(tmpdir(), 'hos-4478-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, source] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), source);
    }
    return run({ root, exceptions });
}

describe('writes with drizzle', () => {
    it.each([
        ['price', 'tx.update(accommodations).set({ price: { price: 1 } });'],
        ['extraInfo', 'tx.update(accommodations).set({ extraInfo });'],
        ['a cast', 'tx.update(accommodations).set({ price } as unknown as Row);'],
        ['a const', 'const patch = { price }; tx.update(accommodations).set(patch);'],
        ['a spread', 'const patch = { price }; tx.update(accommodations).set({ ...patch, a });'],
        ['a conditional', 'tx.update(accommodations).set({ ...(x ? { price } : {}) });'],
        ['the schema namespace', 'tx.update(schema.accommodations).set({ price });'],
        ['an object of unknown content', 'tx.update(accommodations).set(input.patch);']
    ])('are found with %s', (_case, body) => {
        expect(rules(body)).toEqual(['drizzle:2']);
    });

    it.each([
        ['another column', 'tx.update(accommodations).set({ isFeatured, updatedAt });'],
        ['another table', 'tx.update(events).set({ price, extraInfo });'],
        ['a key inside another column', 'tx.update(accommodations).set({ seo: { price } });']
    ])('are not found with %s', (_case, body) => {
        expect(rules(body)).toEqual([]);
    });
});

describe('writes with the model', () => {
    it.each([
        ['the instance', 'accommodationModel.update({ id }, { price }, tx);'],
        ['updateById', "accommodationModel.updateById(id, { 'extraInfo': x });"],
        ['a new model', 'new AccommodationModel().update({ id }, { price });'],
        [
            'a member',
            'class S { model: AccommodationModel; f() { this.model.update(w, { price }); } }'
        ]
    ])('are found with %s', (_case, body) => {
        expect(rules(body)).toEqual(['model:2']);
    });

    it.each([
        ['another column', 'accommodationModel.update({ id }, { isVerified: true });'],
        ['a filter by the column', 'accommodationModel.update({ price }, { isVerified: true });'],
        ['another model', 'eventModel.update({ id }, { price });']
    ])('are not found with %s', (_case, body) => {
        expect(rules(body)).toEqual([]);
    });
});

describe('writes with SQL', () => {
    it.each([
        ['price', '`UPDATE accommodations SET price = NULL WHERE id = 1`;'],
        ['extra_info', '\'update "accommodations" set a = 1, "extra_info" = $1\';'],
        ['the table interpolated', sqlTag('UPDATE ', 'accommodations', ' SET price = NULL')],
        [
            'the column interpolated',
            sqlTag('UPDATE accommodations SET ', 'accommodations.extraInfo', ' = NULL')
        ]
    ])('are found with %s', (_case, body) => {
        expect(rules(body)).toEqual(['sql:2']);
    });

    it.each([
        ['another column', "'UPDATE accommodations SET name = $2 WHERE id = $1';"],
        ['another table', "'UPDATE accommodation_unit_group SET price = 1';"],
        ['a read', "'SELECT price FROM accommodations WHERE extra_info = $1';"]
    ])('are not found with %s', (_case, body) => {
        expect(rules(body)).toEqual([]);
    });
});

describe('the closed list', () => {
    const WRITE = `${IMPORT}tx.update(accommodations).set({ price });\n`;
    const listed: WriterException = { file: FILE, writes: 1, why: 'x' };

    it('rejects a new writer and says where it is', () => {
        const { exitCode, output } = check({ [FILE]: WRITE });
        expect(exitCode).toBe(1);
        expect(output).toContain(`FAIL (drizzle) ${FILE}:2`);
    });

    it('accepts the listed writer', () => {
        expect(check({ [FILE]: WRITE }, [listed]).exitCode).toBe(0);
    });

    it('rejects a second write in a listed file', () => {
        const { exitCode, output } = check({ [FILE]: WRITE + WRITE }, [listed]);
        expect(exitCode).toBe(1);
        expect(output).toContain('listed with 1 write(s) and has 2');
    });

    it('rejects an entry whose file no longer writes', () => {
        expect(check({ [FILE]: IMPORT }, [listed]).exitCode).toBe(1);
    });

    it('does not look at tests', () => {
        const test = 'packages/service-core/src/services/accommodation/other.test.ts';
        expect(check({ [test]: WRITE }).exitCode).toBe(0);
    });

    it('gives a reason for every entry', () => {
        for (const { why } of WRITER_EXCEPTIONS) expect(why.length).toBeGreaterThan(20);
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:unit-derived-writers' }))(
        'is green over the repository',
        () => {
            const { exitCode, output } = run();
            expect(output).toContain('OK unit-derived-writers');
            expect(exitCode).toBe(0);
        }
    );
});
