/**
 * HOS-4312 (F5.3, AC-F5-6.3): the guard over the almost identical files of the admin panel.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    grownGroups,
    judge,
    LIMIT_PATH,
    measurePanel,
    ORIGIN_PATH,
    readDuplicatesBase,
    updateLimit
} from '../check-admin-duplicates.js';
import { findNearDuplicates, maskEntities, normalizeLines } from '../lib/near-duplicates.js';

/** A hook file of an entity, 20 lines of code. */
const hookOf = ({ entity, plural }: { readonly entity: string; readonly plural: string }) => {
    const upper = entity.charAt(0).toUpperCase() + entity.slice(1);
    return `import { useQuery } from '@tanstack/react-query';
import { fetch${upper} } from './${entity}-api';

export const ${entity}Keys = {
    all: ['${plural}'] as const,
    detail: (id: string) => [...${entity}Keys.all, id] as const
};

export function use${upper}(id: string) {
    const query = useQuery({
        queryKey: ${entity}Keys.detail(id),
        queryFn: () => fetch${upper}({ id }),
        enabled: Boolean(id),
        staleTime: 1000
    });
    return {
        ${entity}: query.data,
        isLoading: query.isLoading,
        error: query.error,
        refetch: query.refetch
    };
}
`;
};

const AMENITY = {
    file: 'a/amenity.ts',
    source: hookOf({ entity: 'amenity', plural: 'amenities' })
};
const VENUE = { file: 'b/venue.ts', source: hookOf({ entity: 'venue', plural: 'venues' }) };
const OTHER = {
    file: 'c/dates.ts',
    source: `export function daysBetween(from: Date, to: Date): number {
    const start = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const end = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((end - start) / 86_400_000);
}

export function addDays(date: Date, days: number): Date {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
}

export function isWeekend(date: Date): boolean {
    const day = date.getDay();
    if (day === 0) return true;
    return day === 6;
}
`
};
/** Lines of {@link hookOf} with something on them. */
const HOOK_LINES = AMENITY.source.split('\n').filter((line) => line.trim() !== '').length;

describe('maskEntities', () => {
    it.each([
        ['useAmenityQuery', 'use#query'],
        ['amenities', '#'],
        ['EVENT_LOCATION_KEYS', '#_keys'],
        ['eventLocationKeys', '#keys'],
        ['PointOfInterest', '#'],
        ['usePostTagList', 'use#list'],
        ['queryClient', 'query#'],
        ['isLoading', 'isloading']
    ])('reads %s as %s', (name, masked) => {
        expect(maskEntities(name)).toBe(masked);
    });
});

describe('normalizeLines', () => {
    it('drops comments and blank lines, and marks every text', () => {
        const bare = 'const a = \'uno\';\nconst b = <p title="x">Hola</p>;\n';
        const commented = `/** Doc. */
// Note.
const a = 'dos // not a comment';

const b = <p title="y">Chau</p>; /* tail */
`;
        expect(normalizeLines({ file: 'x.tsx', source: commented })).toEqual(
            normalizeLines({ file: 'x.tsx', source: bare })
        );
        expect(normalizeLines({ file: 'x.tsx', source: bare })).toHaveLength(2);
    });

    it('keeps the code apart: another operator is another line', () => {
        const lines = (source: string) => normalizeLines({ file: 'x.ts', source });
        expect(lines('a > b;')).not.toEqual(lines('a < b;'));
    });
});

describe('findNearDuplicates', () => {
    it('finds two copies with the names changed and counts one of them', () => {
        expect(findNearDuplicates({ files: [AMENITY, VENUE, OTHER] })).toEqual({
            groups: [{ files: [AMENITY.file, VENUE.file], redundantLines: HOOK_LINES }],
            duplicatedFiles: 2,
            redundantLines: HOOK_LINES
        });
    });

    it('ignores two different files', () => {
        expect(findNearDuplicates({ files: [AMENITY, OTHER] }).groups).toEqual([]);
    });

    it('takes 80 % of the lines as alike and less as different', () => {
        const file = (name: string, own: number) => ({
            file: name,
            source: Array.from({ length: 20 }, (_, i) =>
                i < own ? `${name}${i}();` : `shared${i}();`
            ).join('\n')
        });
        const groupsWith = (own: number) =>
            findNearDuplicates({ files: [file('one', own), file('two', own)] }).groups.length;

        expect(groupsWith(4)).toBe(1);
        expect(groupsWith(5)).toBe(0);
    });

    it('does not take the same lines in another order as a copy', () => {
        const lines = Array.from({ length: 20 }, (_, i) => `step${i}();`);
        const files = [
            { file: 'a.ts', source: lines.join('\n') },
            { file: 'b.ts', source: [...lines].reverse().join('\n') }
        ];
        expect(findNearDuplicates({ files }).groups).toEqual([]);
    });

    it('leaves the longest file of the group out of the count', () => {
        const longer = { file: 'b/venue.ts', source: `${VENUE.source}export const more = 1;\n` };
        expect(findNearDuplicates({ files: [longer, AMENITY] }).redundantLines).toBe(HOOK_LINES);
    });

    it('answers the same whatever the order of the files', () => {
        const third = { file: 'd/plan.ts', source: hookOf({ entity: 'plan', plural: 'plans' }) };
        // Much longer than the copies, so it lands between them when nobody sorts.
        const long = {
            file: 'e/long.ts',
            source: Array.from({ length: 200 }, (_, i) => `long${i}();`).join('\n')
        };
        const files = [AMENITY, long, VENUE, OTHER, third];
        const report = findNearDuplicates({ files });

        expect(report.groups[0]?.files).toEqual([AMENITY.file, VENUE.file, third.file]);
        expect(findNearDuplicates({ files: [...files].reverse() })).toEqual(report);
        expect(findNearDuplicates({ files: [third, OTHER, AMENITY, long, VENUE] })).toEqual(report);
    });
});

describe('judge', () => {
    const base = { limit: 100, origin: 'origin' };

    it('passes at the limit', () => {
        expect(judge({ total: 100, limit: 100, origin: 'origin', base })).toEqual({
            failures: [],
            notices: []
        });
    });

    it('fails one line above it', () => {
        const { failures } = judge({ total: 101, limit: 100, origin: 'origin', base });
        expect(failures).toEqual([expect.stringContaining('1 above the limit of 100')]);
    });

    it('passes below it and says the limit can go down', () => {
        const { failures, notices } = judge({ total: 90, limit: 100, origin: 'origin', base });
        expect(failures).toEqual([]);
        expect(notices).toEqual([expect.stringContaining('--update')]);
    });

    it('fails when the change raises the limit or edits the origin', () => {
        const { failures } = judge({ total: 101, limit: 101, origin: 'edited', base });
        expect(failures).toEqual([
            expect.stringContaining('went up from 100 to 101'),
            expect.stringContaining(ORIGIN_PATH)
        ]);
    });

    it('accepts the change that adds the two files', () => {
        const added = { limit: null, origin: null };
        expect(judge({ total: 5, limit: 5, origin: 'x', base: added }).failures).toEqual([]);
    });
});

describe('over a git repository', () => {
    let repoRoot = '';
    const write = (path: string, text: string) => {
        mkdirSync(dirname(join(repoRoot, path)), { recursive: true });
        writeFileSync(join(repoRoot, path), text);
    };
    const git = (...args: readonly string[]) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
            cwd: repoRoot,
            encoding: 'utf8'
        }).trim();
    const commit = (): string => {
        git('add', '.');
        git('commit', '-qm', 'x', '--no-verify');
        return git('rev-parse', 'HEAD');
    };
    const SRC = 'apps/admin/src';

    beforeEach(() => {
        repoRoot = mkdtempSync(join(tmpdir(), 'admin-duplicates-'));
        git('init', '-q');
        write(`${SRC}/amenity.ts`, `// Ñandú\n${AMENITY.source}`);
        write(`${SRC}/venue.ts`, VENUE.source);
        write(`${SRC}/other.ts`, OTHER.source);
    });
    afterEach(() => rmSync(repoRoot, { recursive: true, force: true }));

    it('measures a commit like the files on disk, without tests nor generated files', () => {
        write(`${SRC}/plan.test.ts`, VENUE.source);
        write(`${SRC}/plan.gen.ts`, VENUE.source);
        const sha = commit();
        const onDisk = measurePanel({ repoRoot, minScanned: 1 });

        expect(onDisk.groups.map(({ files }) => files)).toEqual([
            [`${SRC}/amenity.ts`, `${SRC}/venue.ts`]
        ]);
        rmSync(join(repoRoot, SRC, 'venue.ts'));
        expect(measurePanel({ repoRoot, minScanned: 1 }).groups).toEqual([]);
        expect(measurePanel({ repoRoot, ref: sha, minScanned: 1 })).toEqual(onDisk);
    });

    it('sees a copy that is not in git yet, and names its group', () => {
        const before = measurePanel({ repoRoot, ref: commit(), minScanned: 1 });
        write(`${SRC}/plan.ts`, hookOf({ entity: 'plan', plural: 'plans' }));
        const now = measurePanel({ repoRoot, minScanned: 1 });

        expect(now.redundantLines).toBe(before.redundantLines + HOOK_LINES);
        expect(grownGroups({ before, now }).map(({ files }) => files.length)).toEqual([3]);
        expect(grownGroups({ before, now: before })).toEqual([]);
    });

    it('leaves out the excluded files, and refuses one that is not there', () => {
        const ref = commit();
        const measure = (excluded: readonly string[]) =>
            measurePanel({ repoRoot, ref, excluded, minScanned: 1 });

        expect(measure([`${SRC}/venue.ts`]).groups).toEqual([]);
        expect(() => measure([`${SRC}/typo.ts`])).toThrow(/typo\.ts/);
    });

    it('fails when it sees too few files', () => {
        expect(() => measurePanel({ repoRoot })).toThrow(/scanned only 3 files/);
    });

    it('lowers the limit and never raises it', () => {
        mkdirSync(join(repoRoot, 'scripts/guards'), { recursive: true });
        const limit = () => JSON.parse(readFileSync(join(repoRoot, LIMIT_PATH), 'utf8'));
        const update = (redundantLines: number) =>
            updateLimit({ repoRoot, totals: { groups: 1, files: 2, redundantLines } });

        update(20);
        update(10);
        expect(limit()).toMatchObject({ groups: 1, files: 2, redundantLines: 10 });
        expect(() => update(11)).toThrow(/never raises/);
        expect(limit().redundantLines).toBe(10);
    });

    it('reads the two files of the base, and fails when the base cannot be read', () => {
        const empty = commit();
        write(LIMIT_PATH, '{ "redundantLines": 7 }');
        write(ORIGIN_PATH, '{}');
        const full = commit();

        expect(readDuplicatesBase({ repoRoot, baselineSha: empty })).toEqual({
            sha: empty,
            limit: null,
            origin: null
        });
        expect(readDuplicatesBase({ repoRoot, baselineSha: full })).toEqual({
            sha: full,
            limit: 7,
            origin: '{}'
        });
        expect(() => readDuplicatesBase({ repoRoot, baselineSha: 'f'.repeat(40) })).toThrow(
            /cannot be read/
        );
    });
});
