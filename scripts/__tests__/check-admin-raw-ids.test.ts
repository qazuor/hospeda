/**
 * HOS-4597 (F8.28, AC-F8-4.1): the guard over the raw ids the admin panel shows.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, runCheck } from '../check-admin-raw-ids.js';
import { findRawIdSites, findUuidCopy, type RawIdSite } from '../lib/admin-raw-id-sites.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const FILE = 'apps/admin/src/features/things/Things.tsx';

const kinds = (source: string) =>
    findRawIdSites({ files: [{ file: FILE, source }] }).map(({ kind }) => kind);

describe('what shows an id', () => {
    it.each([
        ['a JSX child', 'const a = <p>{row.id}</p>;', 'jsx-text'],
        ['a foreign id', 'const a = <p>{row.ownerId}</p>;', 'jsx-text'],
        ['an element access', "const a = <p>{row['ownerId']}</p>;", 'jsx-text'],
        ['a template', 'const a = <p>{`Pago ${row.paymentId}`}</p>;', 'jsx-text'],
        ['String()', 'const a = <p>{String(id)}</p>;', 'jsx-text'],
        ['a guarded child', 'const a = <p>{row.id && row.id}</p>;', 'jsx-text'],
        ['a ternary branch', "const a = <p>{on ? row.userId : '-'}</p>;", 'jsx-text'],
        ['a title attribute', 'const a = <Card title={row.userId} />;', 'text-prop'],
        ['a title property', 'const a = { title: `Ficha ${id}` };', 'text-prop'],
        ['an option label', 'const a = { label: user.id };', 'text-prop'],
        ['a name with ??', 'const a = user.name ?? user.id;', 'fallback'],
        ['a name with ||', 'const a = owner.displayName || ownerId;', 'fallback'],
        ['a name in a ternary', 'const a = user.email ? user.email : user.id;', 'fallback'],
        ['a longer chain of names', 'const a = x.name ?? x.email ?? x.id;', 'fallback'],
        [
            'a cell that returns it',
            'const a = { cell: ({ row }) => row.original.userId };',
            'column'
        ],
        [
            'a cell with a body',
            'const a = { cell({ row }) { return row.original.id; } };',
            'column'
        ],
        ['joined picked ids', "const a = items.map((i) => i.id).join(', ');", 'joined'],
        ['a joined list of ids', "const a = row.userIds.join(', ');", 'joined'],
        ['a slice', 'const a = row.id.slice(0, 8);', 'truncated'],
        [
            'a slice in JSX, counted once',
            'const a = <p>{row.userId.substring(0, 8)}</p>;',
            'jsx-text'
        ],
        ['a column with no cell', "const a = { accessorKey: 'ownerId' };", 'column'],
        ['a translation param', "const a = t('a.b', { id: row.id });", 'translation-param'],
        ['a shorthand param', "const a = tr('a.b', { userId });", 'translation-param']
    ])('sees %s', (_name, source, kind) => {
        expect(kinds(source)).toEqual([kind]);
    });

    it.each([
        ['a DOM id', 'const a = <label htmlFor={inputId} id={labelId} key={row.id} />;'],
        ['a name', 'const a = <p>{row.name}</p>;'],
        ['ids joined for a query', "const a = items.map((i) => i.id).join(',');"],
        ['the message of a field', 'const a = <p>{errors.destinationId}</p>;'],
        ['an element behind a condition', 'const a = <p>{userId && <Name userId={userId} />}</p>;'],
        ['a column with a cell', "const a = { accessorKey: 'ownerId', cell: () => null };"],
        ['a column with a widget', "const a = { accessorKey: 'id', widgetRenderer: () => null };"],
        ['a slice of a list of ids', 'const a = selectedIds.slice(0, 10);'],
        ['an id as a value', 'const a = { value: row.id, path: `/a/${row.id}` };'],
        ['an empty fallback', "const a = row.entityId ?? '';"]
    ])('accepts %s', (_name, source) => {
        expect(kinds(source)).toEqual([]);
    });

    it('gives the line of each place', () => {
        const [site] = findRawIdSites({
            files: [{ file: FILE, source: 'const a = 1;\nconst b = <p>{row.id}</p>;' }]
        });

        expect(site).toEqual({ file: FILE, line: 2, kind: 'jsx-text', text: 'row.id' });
    });

    it('sees "UUID" in a text and not in a key', () => {
        const source =
            '{\n    "uuidLabel": "Identificador",\n    "hint": "Pegá el UUID completo"\n}';

        expect(findUuidCopy({ files: [{ file: 'es/admin-x.json', source }] })).toEqual([
            expect.objectContaining({ line: 3, kind: 'uuid-copy' })
        ]);
    });
});

describe('the list only shrinks', () => {
    const site: RawIdSite = { file: FILE, line: 3, kind: 'jsx-text', text: 'row.id' };
    const noBase = { list: null, renames: new Map<string, string>() };
    const base = (list: Record<string, number>, renames: [string, string][] = []) => ({
        list,
        renames: new Map(renames)
    });

    it('fails on a new place, naming file and line', () => {
        const { failures } = evaluate({ sites: [site], list: {}, base: noBase });

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain(`${FILE}:3 — jsx-text: row.id`);
    });

    it('accepts the places already listed', () => {
        const list = { [FILE]: 1 };

        expect(evaluate({ sites: [site], list, base: base(list) })).toEqual({ failures: [] });
    });

    it('fails when the list grows over the base', () => {
        const { failures } = evaluate({
            sites: [site, site],
            list: { [FILE]: 2 },
            base: base({ [FILE]: 1 })
        });

        expect(failures).toEqual([expect.stringContaining('The list only shrinks.')]);
    });

    it('lets a renamed file keep its amount', () => {
        const { failures } = evaluate({
            sites: [site],
            list: { [FILE]: 1 },
            base: base({ 'old.tsx': 1 }, [[FILE, 'old.tsx']])
        });

        expect(failures).toEqual([]);
    });

    it('fails when a file improved and the list was not lowered', () => {
        const { failures } = evaluate({ sites: [], list: { [FILE]: 1 }, base: noBase });

        expect(failures).toEqual([expect.stringContaining('down from 1 to 0')]);
        expect(failures[0]).toContain('pnpm check:admin-raw-ids --update');
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:admin-raw-ids' }))(
        'passes on the panel of this repository',
        () => {
            expect(runCheck({ repoRoot: join(import.meta.dirname, '../..') }).failures).toEqual([]);
        }
    );
});
