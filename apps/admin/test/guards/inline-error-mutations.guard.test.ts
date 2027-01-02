/**
 * Guard: a mutation whose screen shows its error says so, and only that one (HOS-3906).
 *
 * The panel raises a global notice for every mutation that fails. A screen that already
 * shows the error declares `meta: { errorNotice: 'silent' }`, or the person reads it twice.
 * A mutation declared `silent` whose screen shows nothing is worse: it fails in silence.
 *
 * Both directions are read from the source, use by use:
 * - the screen shows the error and the mutation is not silent: fails. There is no list of
 *   exceptions (HOS-3916): a new mutation declares it from the start;
 * - the mutation is silent and a screen that uses it does not show the error: fails.
 *
 * What counts as showing an error, and what the scan cannot see, is in
 * `test/helpers/mutation-error-notice/evidence.ts`. Test files are not scanned.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import { raisesErrorToast } from '../helpers/mutation-error-notice/evidence';
import { type SourceFiles, walk } from '../helpers/mutation-error-notice/module-graph';
import {
    ENTITY_SAVE_SCREEN,
    type MutationUse,
    scanMutationUses
} from '../helpers/mutation-error-notice/scan';

const SRC_DIR = resolve(__dirname, '../../src');
/** Time budget for the full-tree scan; the vitest default (5s) is too tight on CI. */
const SCAN_TIMEOUT_MS = 60_000;

/** Every source file of the panel that ships. */
function readPanel(): SourceFiles {
    const files = new Map<string, string>();
    const visit = (directory: string): void => {
        for (const entry of readdirSync(directory)) {
            const path = join(directory, entry);
            if (statSync(path).isDirectory()) {
                if (entry !== '__tests__') visit(path);
            } else if (/\.tsx?$/.test(entry) && !/(\.test\.tsx?|\.gen\.ts)$/.test(entry))
                files.set(relative(SRC_DIR, path), readFileSync(path, 'utf8'));
        }
    };
    visit(SRC_DIR);
    return files;
}

/** Mutations whose error some screen shows without silencing the notice. */
const undeclared = (uses: readonly MutationUse[]): string[] =>
    [...new Set(uses.filter((use) => use.shown && !use.silent).map((use) => use.action))].sort();

/** Uses that silence the notice in a screen that does not show the error. */
const muted = (uses: readonly MutationUse[]): string[] =>
    uses.filter((use) => use.silent && !use.shown).map((use) => `${use.action} at ${use.at}`);

describe('mutations that show their own error (HOS-3906)', () => {
    let panel: SourceFiles;
    let uses: readonly MutationUse[];

    beforeAll(() => {
        panel = readPanel();
        uses = scanMutationUses({ files: panel });
    }, SCAN_TIMEOUT_MS);

    it('should see the mutations of the panel', () => {
        expect(new Set(uses.map((use) => use.action)).size).toBeGreaterThan(200);
    });

    it('should declare silent every mutation whose screen shows the error', () => {
        expect(
            undeclared(uses),
            "These screens show the error: add `meta: { errorNotice: 'silent' }` to the mutation"
        ).toEqual([]);
    });

    it('should not silence a mutation in a screen that does not show the error', () => {
        expect(muted(uses), 'Show the error in the screen, or remove `silent`').toEqual([]);
    });

    it('should trust the entity edit form only while it shows the failure of the save', () => {
        const source = ts.createSourceFile(
            ENTITY_SAVE_SCREEN,
            panel.get(ENTITY_SAVE_SCREEN) ?? '',
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TSX
        );
        const saves: boolean[] = [];
        walk(source, (node) => {
            if (ts.isTryStatement(node) && /\bsave\(/.test(node.tryBlock.getText()))
                saves.push(
                    // Field errors alone do not reach a failure that names no field.
                    !!node.catchClause && raisesErrorToast(node.catchClause.block)
                );
        });
        expect(saves).toEqual([true]);
    });
});

const IMPORT = "import { useMutation } from '@tanstack/react-query';";

/** Scans one hook file and one screen. */
function scanCase({
    meta = '',
    imports = IMPORT,
    call = 'useMutation',
    screen,
    more = {}
}: {
    readonly meta?: string;
    readonly imports?: string;
    readonly call?: string;
    readonly screen: string;
    readonly more?: Readonly<Record<string, string>>;
}): { readonly undeclared: string[]; readonly muted: string[] } {
    const uses = scanMutationUses({
        files: new Map(
            Object.entries({
                'hooks/use-thing.ts': `${imports}
                export function useSaveThing(options) {
                    return ${call}({ ${meta} mutationFn: save });
                }`,
                'routes/thing.tsx': `import { useSaveThing } from '@/hooks/use-thing';\n${screen}`,
                ...more
            })
        )
    });
    expect(uses.length).toBeGreaterThan(0);
    return { undeclared: undeclared(uses), muted: muted(uses) };
}

const SILENT = "meta: { errorNotice: 'silent' },";
const ACTION = 'hooks/use-thing.ts#useSaveThing';

const SHOWN: Readonly<Record<string, string>> = {
    'reads isError': `function Page() {
        const save = useSaveThing();
        return save.isError ? <p role="alert">x</p> : null;
    }`,
    'destructures error': `function Page() {
        const { mutate, error } = useSaveThing();
        return <p>{error?.message}</p>;
    }`,
    'raises an error toast in the catch': `function Page() {
        const save = useSaveThing();
        const run = async () => {
            try { await save.mutateAsync(); } catch { addToast({ message: 'x', variant: 'error' }); }
        };
    }`,
    'raises an error toast in onError': `function Page() {
        const save = useSaveThing();
        const run = () => save.mutate(1, { onError: () => addToast({ variant: 'error' }) });
    }`,
    'fills an error state in the catch of its caller': `function Page() {
        const save = useSaveThing();
        const run = async () => { await save.mutateAsync(); };
        const submit = async () => { try { await run(); } catch (e) { setError(e.message); } };
    }`,
    'marks its result as failed in the catch': `function Page() {
        const save = useSaveThing();
        const run = async () => {
            try { await save.mutateAsync(); setResult('saved'); } catch { setResult('failed'); }
        };
    }`
};

const HIDDEN: Readonly<Record<string, string>> = {
    'ignores the failure': `function Page() {
        const save = useSaveThing();
        return <button onClick={() => save.mutate(1)} />;
    }`,
    'only raises a success toast': `function Page() {
        const save = useSaveThing();
        const run = async () => {
            try { await save.mutateAsync(); addToast({ variant: 'success' }); } catch { log(); }
        };
    }`,
    'clears the error state': `function Page() {
        const save = useSaveThing();
        const run = async () => { try { await save.mutateAsync(); } catch { setError(null); } };
    }`
};

describe('a new mutation of the panel', () => {
    const screen = (meta: string): string => `${IMPORT}
        export function NewScreen() {
            const save = useMutation({ mutationFn: send, ${meta} });
            return save.isError ? <p role="alert">x</p> : null;
        }`;

    it.each([
        ['fails when it does not declare its error', '', ['routes/new-screen.tsx#NewScreen']],
        ['passes when it declares it', SILENT, []]
    ])(
        '%s',
        (_name, meta, expected) => {
            const files = new Map([...readPanel(), ['routes/new-screen.tsx', screen(meta)]]);
            expect(undeclared(scanMutationUses({ files }))).toEqual(expected);
        },
        SCAN_TIMEOUT_MS
    );
});

describe('scan of invented screens', () => {
    it('requires a rendered notice for the app form that owns the save callback', () => {
        const more = {
            'lib/forms/use-app-form.ts': 'export function useAppForm() {}',
            'lib/forms/SubmitNotice.tsx': 'export function SubmitNotice() {}',
            'components/Editor.tsx': `import { useAppForm as useEditor } from '@/lib/forms/use-app-form';
                import { SubmitNotice as Notice } from '@/lib/forms/SubmitNotice';
                export function Editor({ submit }) {
                    const { noticeProps: saveNotice } = useEditor({ onSave: submit });
                    return <Notice {...saveNotice} />;
                }`,
            'components/Wrapper.tsx': `import { Editor } from './Editor';
                export function Wrapper({ submit }) { return <Editor submit={submit} />; }`
        };
        const screen = `import { Wrapper } from '../components/Wrapper';
            function Page() {
                const save = useSaveThing();
                const run = () => save.mutateAsync();
                return <Wrapper submit={run} />;
            }`;
        expect(scanCase({ more, screen }).undeclared).toEqual([ACTION]);
        expect(scanCase({ more, screen, meta: SILENT }).muted).toEqual([]);
        expect(
            scanCase({
                more: {
                    ...more,
                    'components/Editor.tsx': more['components/Editor.tsx'].replace(
                        '<Notice {...saveNotice} />',
                        '<Notice />'
                    )
                },
                screen,
                meta: SILENT
            }).muted
        ).toHaveLength(1);
    });

    it.each(Object.entries(SHOWN))('should ask for silent when the screen %s', (_name, screen) => {
        expect(scanCase({ screen })).toEqual({ undeclared: [ACTION], muted: [] });
        expect(scanCase({ screen, meta: SILENT })).toEqual({ undeclared: [], muted: [] });
    });

    it.each(Object.entries(HIDDEN))('should reject silent when the screen %s', (_name, screen) => {
        expect(scanCase({ screen })).toEqual({ undeclared: [], muted: [] });
        expect(scanCase({ screen, meta: SILENT }).muted).toEqual([
            `${ACTION} at routes/thing.tsx:3`
        ]);
    });

    it.each([
        [
            'renamed in the import',
            "import { useMutation as useWrite } from '@tanstack/react-query';",
            'useWrite'
        ],
        [
            'renamed to a name that is not one of a hook',
            "import { useMutation as write } from '@tanstack/react-query';",
            'write'
        ],
        [
            'read from a namespace',
            "import * as query from '@tanstack/react-query';",
            'query.useMutation'
        ],
        [
            'read from a namespace with brackets',
            "import * as query from '@tanstack/react-query';",
            "query['useMutation']"
        ],
        [
            'kept in a constant from a namespace with brackets',
            "import * as query from '@tanstack/react-query'; const write = query['useMutation'];",
            'write'
        ],
        ['kept in a constant', `${IMPORT} const useWrite = useMutation;`, 'useWrite'],
        [
            'kept in a constant from a namespace',
            "import * as query from '@tanstack/react-query'; const { useMutation: write } = query;",
            'write'
        ],
        ['exported again by the panel', "import { useWrite } from '@/lib/query';", 'useWrite'],
        ['exported again with a star', "import { useMutation } from '@/lib/star';", 'useMutation'],
        [
            'read from a namespace of the panel',
            "import * as query from '@/lib/query';",
            'query.useWrite'
        ],
        ['called with its types', IMPORT, 'useMutation<Thing, Error>'],
        ['called between parentheses', IMPORT, '(useMutation)']
    ])('should see useMutation %s', (_name, imports, call) => {
        const more = {
            'lib/query.ts': "export { useMutation as useWrite } from '@tanstack/react-query';",
            'lib/star.ts': "export * from '@tanstack/react-query';"
        };
        const shown = 'function Page() { const save = useSaveThing(); return save.isError; }';
        const hidden = 'function Page() { const save = useSaveThing(); return save.isPending; }';
        const base = { imports, call, more };
        expect(scanCase({ ...base, screen: shown }).undeclared).toEqual([ACTION]);
        expect(scanCase({ ...base, screen: shown, meta: SILENT }).undeclared).toEqual([]);
        expect(scanCase({ ...base, screen: hidden, meta: SILENT }).muted).toHaveLength(1);
    });

    it('should not take a useMutation of another library for the one of the panel', () => {
        const imports = "import { useMutation } from 'other-library';";
        const files = new Map([
            [
                'a.tsx',
                `${imports} function Page() { const save = useMutation({}); return save.isError; }`
            ]
        ]);
        expect(scanMutationUses({ files })).toEqual([]);
    });

    it('should judge a hook with an option by what each screen passes', () => {
        const meta = 'meta: { errorNotice: options.errorNotice },';
        const screen = (argument: string, body: string): string =>
            `function Page() { const save = useSaveThing(${argument}); return ${body}; }`;
        const passes = "{ errorNotice: 'silent' }";
        expect(scanCase({ meta, screen: screen('', 'save.isError') }).undeclared).toEqual([ACTION]);
        expect(scanCase({ meta, screen: screen(passes, 'save.isError') }).undeclared).toEqual([]);
        expect(scanCase({ meta, screen: screen(passes, 'save.isPending') }).muted).toHaveLength(1);
        expect(scanCase({ meta, screen: screen('', 'save.isPending') }).muted).toEqual([]);
    });

    it('should follow the action and its hook into the component that gets them', () => {
        const more = {
            'components/Row.tsx': `export function Row({ useSave, save }) {
                const own = useSave();
                return own.isError || save.isPending;
            }`
        };
        const screen = (props: string): string => `import { Row } from '../components/Row';
            function Page() { const save = useSaveThing(); return <Row ${props} />; }`;
        const cell = `import { Row } from '../components/Row';
            const columns = () => createElement(Row, { useSave: useSaveThing });`;
        expect(scanCase({ more, screen: cell }).undeclared).toEqual([ACTION]);
        expect(scanCase({ more, screen: screen('save={save}'), meta: SILENT }).muted).toHaveLength(
            1
        );
    });

    it.each([
        ['shows the failed notice', "{{ failed: 'x' }[notice]}", 0],
        ['has no text for a failure', "{{ saved: 'x' }[notice]}", 1],
        ['receives the notice and ignores it', 'null', 1]
    ])('should judge a spread result by the component that %s', (_name, body, mutedCount) => {
        const more = {
            'components/Queue.tsx': `export function Queue({ notice }) { return <p>${body}</p>; }`
        };
        const screen = `import { Queue } from '../components/Queue';
            function Page() { const { decisions } = useSaveThing(); return <Queue {...decisions} />; }`;
        expect(scanCase({ more, screen, meta: SILENT }).muted).toHaveLength(mutedCount);
    });

    it('should follow a hook given to a cell as a member of what a factory returned', () => {
        const more = {
            'lib/states.ts': `${IMPORT}
            export const createStates = () => {
                const useModerate = () => useMutation({ mutationFn: save });
                return { useModerate };
            };`,
            'components/Cell.tsx': `export function Cell({ useSave }) {
                const save = useSave();
                return save.isError;
            }`
        };
        const screen = `import { Cell } from '../components/Cell';
            import { createStates } from '@/lib/states';
            const STATES = createStates();
            const columns = () => createElement(Cell, { useSave: STATES.useModerate });
            function Other() { return useSaveThing().isPending; }`;
        expect(scanCase({ more, screen }).undeclared).toEqual(['lib/states.ts#useModerate']);
    });

    it('should follow a hook built by a factory, spread and renamed', () => {
        const more = {
            'lib/base.ts': `${IMPORT}
            export const createBase = () => {
                const useUpdate = () => useMutation({ mutationFn: save });
                return { useUpdate };
            };`,
            'lib/listing.ts': `import { createBase } from './base';
                export function createListing() {
                    const crud = createBase();
                    return { ...crud };
                }`,
            'features/venue.ts': `import { createListing } from '@/lib/listing';
                const hooks = createListing();
                export const useUpdateVenue = () => hooks.useUpdate();`,
            'features/index.ts': "export * from './venue';"
        };
        const screen = `import { useUpdateVenue } from '@/features';
            function Page() { const update = useUpdateVenue(); return update.isError; }
            function Other() { return useSaveThing().isPending; }`;
        expect(scanCase({ more, screen }).undeclared).toEqual(['lib/base.ts#useUpdate']);
    });

    it('should not take the error of a hook that only hands it over as shown', () => {
        const more = {
            'hooks/use-panel.ts': `import { useSaveThing } from './use-thing';
                export function usePanel() {
                    const save = useSaveThing();
                    return { error: save.error, save };
                }`
        };
        const screen = `import { usePanel } from '@/hooks/use-panel';
            function Page() { const panel = usePanel(); return panel.save.isPending; }`;
        expect(scanCase({ more, screen, meta: SILENT }).muted).toHaveLength(1);
    });
});
