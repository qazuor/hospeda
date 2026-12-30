/**
 * HOS-4314 (F5.9, AC-F5-2.6): the guard over the admin API calls that do not check the answer.
 *
 * Which calls count, and how the list and the one of the base are compared. The command over git
 * repositories, with renamed files and raw answers, is in `check-admin-fetch-schema-repo.test.ts`.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, scanPanel } from '../check-admin-fetch-schema.js';
import { readUncheckedCalls } from '../lib/admin-call-schemas.js';
import { type CallCounts, LIST_PATH, readList } from '../lib/admin-fetch-schema-list.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const HOOKS = 'apps/admin/src/hooks/use-things.ts';
const SCREEN = 'apps/admin/src/routes/things.tsx';
const IMPORTS =
    "import { z } from 'zod';\nimport { ThingSchema } from '@repo/schemas';\nimport { fetchApi } from '@/lib/api/client';\n";

/** Reads the sources and gives each unchecked call as `file: problem`. */
function unchecked(sources: Readonly<Record<string, string>>): readonly string[] {
    const files = Object.entries(sources).map(([file, source]) => ({ file, source }));
    return readUncheckedCalls({ files }).unchecked.map(
        ({ file, problem }) => `${file}: ${problem}`
    );
}

const MISSING = `${HOOKS}: it has no schema`;
const UNREADABLE = `${HOOKS}: its schema cannot be read`;
const NOT_WRITTEN = `${HOOKS}: the input is not written in the call`;

describe('which calls check the answer', () => {
    it.each([
        ['imported from a package', "fetchApi({ path: '/a', schema: ThingSchema });"],
        ['built in the call', "fetchApi({ path: '/a', schema: z.object({ id: z.string() }) });"],
        [
            'made from a constant of the file',
            "const Base = z.object({});\nconst Page = Base.extend({ a: z.string() });\nfetchApi({ path: '/a', schema: Page });"
        ],
        ['in shorthand', "const schema = ThingSchema;\nfetchApi({ path: '/a', schema });"],
        ['imported in shorthand', "import { schema } from '@repo/s';\nfetchApi({ schema });"],
        [
            'on both sides of a ternary',
            "export const f = (on: boolean) => fetchApi({ path: '/a', schema: on ? ThingSchema : z.string() });"
        ],
        [
            'after a spread nobody can read',
            "import { rest } from '@repo/x';\nfetchApi({ ...rest, path: '/a', schema: ThingSchema });"
        ],
        [
            'in a spread that can be read',
            "const checked = { schema: ThingSchema };\nfetchApi({ path: '/a', ...checked });"
        ]
    ])('accepts a schema %s', (_name, source) => {
        expect(unchecked({ [HOOKS]: `${IMPORTS}${source}` })).toEqual([]);
    });

    it('follows a schema to another file of the panel', () => {
        const schemas = 'apps/admin/src/lib/schemas.ts';
        expect(
            unchecked({
                [schemas]: `${IMPORTS}export const page = (item: z.ZodType) => z.object({ items: z.array(item) });`,
                [HOOKS]: `${IMPORTS}import { page } from '@/lib/schemas';\nfetchApi({ path: '/a', schema: page(ThingSchema) });`
            })
        ).toEqual([]);
    });

    it.each([
        ['no schema', "fetchApi({ path: '/a' });", MISSING],
        ['no schema in a DELETE', "fetchApi({ path: '/a', method: 'DELETE' });", MISSING],
        ['undefined', "fetchApi({ path: '/a', schema: undefined });", MISSING],
        ['undefined with a cast', "fetchApi({ path: '/a', schema: undefined as never });", MISSING],
        [
            'undefined in a constant',
            "const schema = undefined;\nfetchApi({ path: '/a', schema });",
            MISSING
        ],
        [
            'undefined on one side of a ternary',
            "export const f = (on: boolean) => fetchApi({ path: '/a', schema: on ? ThingSchema : undefined });",
            MISSING
        ],
        ['null', "fetchApi({ path: '/a', schema: null });", UNREADABLE],
        [
            'a variable that changes',
            "let schema = ThingSchema;\nschema = undefined;\nfetchApi({ path: '/a', schema });",
            UNREADABLE
        ],
        [
            'a condition that may give false',
            "export const f = (on: boolean) => fetchApi({ path: '/a', schema: on && ThingSchema });",
            UNREADABLE
        ],
        [
            'the whole input in a variable',
            "const input = { path: '/a', schema: ThingSchema };\nfetchApi(input);",
            NOT_WRITTEN
        ],
        ['no input at all', 'fetchApi();', NOT_WRITTEN],
        [
            'a spread that cannot be read',
            "import { rest } from '@repo/x';\nfetchApi({ path: '/a', ...rest });",
            UNREADABLE
        ],
        [
            'a spread that may take the schema away',
            "import { rest } from '@repo/x';\nfetchApi({ path: '/a', schema: ThingSchema, ...rest });",
            UNREADABLE
        ],
        [
            'adminFetch, which gives the raw answer',
            "adminFetch({ url: '/a' });",
            `${HOOKS}: adminFetch never checks the answer`
        ],
        [
            'fetchApi handed over as a value',
            'export const client = { send: fetchApi };',
            `${HOOKS}: fetchApi is handed over as a value`
        ]
    ])('counts a call with %s', (_name, source, expected) => {
        expect(unchecked({ [HOOKS]: `${IMPORTS}${source}` })).toEqual([expected]);
    });

    it('sees a call under another name', () => {
        const source =
            "import { fetchApi as send } from '@/lib/api/client';\nsend({ path: '/a' });";
        const client = 'export const fetchApi = async (input: unknown) => input;';
        expect(unchecked({ 'apps/admin/src/lib/api/client.ts': client, [HOOKS]: source })).toEqual([
            MISSING
        ]);
    });
});

describe('a wrapper or a factory that receives the schema', () => {
    const factory = `${IMPORTS}export function createThings({ path, schema }: { path: string; schema?: z.ZodType }) {\n  return { list: () => fetchApi({ path, schema }) };\n}`;

    it('asks each caller, and names the file of the one without a schema', () => {
        expect(
            unchecked({
                [HOOKS]: factory,
                [SCREEN]: `${IMPORTS}import { createThings } from '@/hooks/use-things';\nexport const good = createThings({ path: '/a', schema: ThingSchema });\nexport const bad = createThings({ path: '/b' });`
            })
        ).toEqual([`${SCREEN}: it has no schema`]);
    });

    it('counts the wrapper when nobody can see who calls it', () => {
        expect(unchecked({ [HOOKS]: factory })).toEqual([UNREADABLE]);
    });

    it('takes the default the wrapper has', () => {
        const source = `${IMPORTS}const get = (path: string, schema = ThingSchema) => fetchApi({ path, schema });\nexport const a = () => get('/a');`;
        expect(unchecked({ [HOOKS]: source })).toEqual([]);
    });

    it('counts a wrapper without schema once, whatever its callers send', () => {
        const source = `${IMPORTS}const send = (path: string, body?: unknown) => fetchApi({ path, ...(body ? { body } : {}) });\nexport const a = () => send('/a');\nexport const b = () => send('/b', {});`;
        expect(unchecked({ [HOOKS]: source })).toEqual([MISSING]);
    });
});

describe('the list only shrinks', () => {
    const calls = (file: string, count: number) =>
        Array.from({ length: count }, (_, index) => ({
            file,
            line: index + 1,
            sender: 'fetchApi' as const,
            problem: 'it has no schema'
        }));
    /** Compares amounts alone: no raw calls and no renamed files. */
    const compare = ({
        calls: found,
        list,
        base
    }: {
        readonly calls: ReturnType<typeof calls>;
        readonly list: CallCounts;
        readonly base: CallCounts | null;
    }) =>
        evaluate({
            calls: found,
            list: { files: list, raw: {} },
            base: { list: base && { files: base, raw: {} }, renames: new Map() }
        });

    it('passes when the tree, the list and the base agree', () => {
        expect(
            compare({ calls: calls(HOOKS, 2), list: { [HOOKS]: 2 }, base: { [HOOKS]: 2 } })
        ).toEqual({ failures: [], notices: [] });
    });

    it('fails when a file goes up, naming it and its lines', () => {
        const { failures } = compare({
            calls: calls(HOOKS, 3),
            list: { [HOOKS]: 2 },
            base: { [HOOKS]: 2 }
        });
        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain(`${HOOKS}: 3 call(s)`);
        expect(failures[0]).toContain(`${HOOKS}:3`);
    });

    it('fails when a new file appears, even if another one goes down', () => {
        const { failures } = compare({
            calls: calls(SCREEN, 1),
            list: { [HOOKS]: 1 },
            base: { [HOOKS]: 1 }
        });
        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain(SCREEN);
    });

    it.each([
        ['raises an entry', HOOKS, 3, { [HOOKS]: 3 }],
        ['adds a file', SCREEN, 1, { [HOOKS]: 2, [SCREEN]: 1 }]
    ])('fails when the same change %s of the list', (_name, file, count, list) => {
        const { failures } = compare({ calls: calls(file, count), list, base: { [HOOKS]: 2 } });
        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain(LIST_PATH);
        expect(failures[0]).toContain(file);
    });

    it('passes and tells when a file goes down', () => {
        const { failures, notices } = compare({
            calls: calls(HOOKS, 1),
            list: { [HOOKS]: 2 },
            base: { [HOOKS]: 2 }
        });
        expect(failures).toEqual([]);
        expect(notices).toEqual([expect.stringContaining('--update')]);
    });

    it('still compares the tree with the list when the base has none', () => {
        const list = { [HOOKS]: 1 };
        expect(compare({ calls: calls(HOOKS, 1), list, base: null }).failures).toEqual([]);
        expect(compare({ calls: calls(HOOKS, 2), list, base: null }).failures).toHaveLength(1);
    });
});

it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:admin-fetch-schema' }))(
    'the real panel has no unchecked call outside the list',
    () => {
        const repoRoot = join(import.meta.dirname, '../..');
        const { read, unchecked: calls } = scanPanel({ repoRoot });
        const base = { list: null, renames: new Map<string, string>() };
        expect(evaluate({ calls, list: readList({ repoRoot }), base }).failures).toEqual([]);
        expect(read).toBeGreaterThan(400);
    }
);
