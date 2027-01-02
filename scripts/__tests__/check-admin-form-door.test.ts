/**
 * HOS-4298 (F4.14, AC-F4-2.7): the guard over the common door of the panel forms.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOOR_FILES, evaluate, findFormMakers } from '../check-admin-form-door.js';
import { ADMIN_SRC, readShippedSources } from '../lib/panel-program.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const SCREEN = 'apps/admin/src/features/things/ThingForm.tsx';
const DOOR = 'apps/admin/src/lib/forms/use-app-form.ts';

const takenBy = (source: string) =>
    findFormMakers({ files: [{ file: SCREEN, source }] }).map(({ taken }) => taken);

describe('what takes a form maker from the library', () => {
    it.each([
        ['single quotes', "import { useForm } from '@tanstack/react-form';", ['useForm']],
        ['double quotes', 'import { useForm } from "@tanstack/react-form";', ['useForm']],
        [
            'several lines',
            "import {\n    FormApi,\n    createFormHook\n} from '@tanstack/react-form';",
            ['FormApi', 'createFormHook']
        ],
        [
            'next to a type',
            "import { type FieldApi, useForm } from '@tanstack/react-form';",
            ['useForm']
        ],
        [
            'under another name',
            "import { useForm as useThing } from '@tanstack/react-form';",
            ['useForm']
        ],
        ['a namespace', "import * as form from '@tanstack/react-form';", ['*']],
        ['a require', "const { useForm } = require('@tanstack/react-form');", ['*']],
        ['a dynamic import', "const load = () => import('@tanstack/react-form');", ['*']],
        ['a re-export', "export { useForm } from '@tanstack/react-form';", ['useForm']],
        ['a star re-export', "export * from '@tanstack/react-form';", ['*']]
    ])('sees %s', (_name, source, expected) => {
        expect(takenBy(source)).toEqual(expected);
    });

    it.each([
        ['an import of types', "import type { useForm } from '@tanstack/react-form';"],
        ['a type specifier', "import { type FormApi } from '@tanstack/react-form';"],
        ['a type re-export', "export type { FormApi } from '@tanstack/react-form';"],
        ['another value of the library', "import { useSelector } from '@tanstack/react-form';"],
        ['another library', "import { useForm } from '@/lib/forms';"],
        ['a comment', "// import { useForm } from '@tanstack/react-form';"]
    ])('accepts %s', (_name, source) => {
        expect(takenBy(source)).toEqual([]);
    });
});

describe('the closed list of exceptions', () => {
    const maker = "import { useForm } from '@tanstack/react-form';";

    it('names the file and line of a form outside the door', () => {
        const failures = evaluate({
            files: [
                { file: SCREEN, source: `// header\n${maker}` },
                { file: DOOR, source: maker }
            ],
            door: [DOOR]
        });

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain(`${SCREEN}:2 takes \`useForm\``);
    });

    it('accepts a listed file', () => {
        expect(evaluate({ files: [{ file: DOOR, source: maker }], door: [DOOR] })).toEqual([]);
    });

    it('fails on an entry whose file does not exist', () => {
        expect(evaluate({ files: [], door: [DOOR] })).toEqual([
            `Exception ${DOOR} names a file that does not exist.`
        ]);
    });

    it('fails on an entry that no longer creates a form', () => {
        expect(
            evaluate({ files: [{ file: DOOR, source: 'export const a = 1;' }], door: [DOOR] })
        ).toEqual([`Exception ${DOOR} no longer creates a form: take it out of the list.`]);
    });

    it('only lists files of the two allowed folders', () => {
        for (const file of DOOR_FILES)
            expect(file).toMatch(/^apps\/admin\/src\/(lib\/forms|components\/entity-form)\//);
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:admin-form-door' }))(
        'passes on the panel of this repository',
        () => {
            const files = readShippedSources({
                root: join(import.meta.dirname, '../..'),
                trees: [ADMIN_SRC]
            });

            expect(evaluate({ files })).toEqual([]);
        }
    );
});
