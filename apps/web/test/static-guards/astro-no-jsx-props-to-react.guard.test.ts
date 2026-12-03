/**
 * @file astro-no-jsx-props-to-react.guard.test.ts
 * @description Static guard (HOS-2749): no `.astro` file may pass a JSX element
 * as a prop to a React component.
 *
 * `icon={<Icon />}` inside Astro builds an Astro template object, not a React
 * element, so the React component throws "Objects are not valid as a React
 * child" and the page answers 500, but only on the branch that renders it
 * (an empty state), which tests with data never reach. The fix is to pass data
 * (an icon name, a `{ href, label }`) and build the element in a `.tsx` wrapper.
 *
 * The detector treats every PascalCase tag not imported from an `.astro` file
 * as React and scans every attribute expression, see `astro-jsx-props-detector`.
 * Fail-closed: there is no exemption list.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { containsJsx, findJsxPropsToReact } from './astro-jsx-props-detector';

const SRC = join(__dirname, '../../src');

function walk(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
            ? walk(join(dir, e.name))
            : e.name.endsWith('.astro')
              ? [join(dir, e.name)]
              : []
    );
}

describe('astro files never pass JSX as a prop to a React component', () => {
    const files = walk(SRC);

    it('scans a non-trivial number of .astro files', () => {
        expect(files.length).toBeGreaterThan(50);
    });

    it('finds no JSX element passed as a prop to a React component', () => {
        const offenders = files.flatMap((f) =>
            findJsxPropsToReact({ source: readFileSync(f, 'utf8') }).map(
                (v) => `${relative(SRC, f)}:${v.line} <${v.component} ${v.prop}={<JSX/>}>`
            )
        );
        expect(offenders).toEqual([]);
    });
});

describe('detector is non-vacuous', () => {
    const wrap = (tpl: string, imports = `import { EmptyState } from '@/components/ui';`) =>
        `---\n${imports}\n---\n${tpl}\n`;

    it.each([
        ['inline icon', `<EmptyState icon={<Icon size={28} />} title="x" />`],
        [
            'multi-line ternary action',
            `<EmptyState\n  action={\n    ok ? (\n      <LinkButton href="/a">a</LinkButton>\n    ) : (\n      <LinkButton href="/b">b</LinkButton>\n    )\n  }\n/>`
        ],
        ['fragment shorthand', `<EmptyState action={<>x</>} />`],
        ['logical and', `<EmptyState icon={show && <Icon />} />`],
        ['map', `<List items={xs.map((x) => <li>{x}</li>)} />`],
        ['template literal expression', '<EmptyState icon={`${<Icon />}`} />'],
        [
            'spread of nothing is fine but nested object value is not',
            `<EmptyState x={{ icon: <Icon /> }} />`
        ]
    ])('flags %s', (_name, tpl) => {
        expect(findJsxPropsToReact({ source: wrap(tpl) }).length).toBeGreaterThan(0);
    });

    it('flags a frontmatter const holding JSX that reaches a React prop', () => {
        const src = `---\nimport { EmptyState } from '@/c';\nconst icon = <Icon />;\n---\n<EmptyState icon={icon} />`;
        expect(findJsxPropsToReact({ source: src }).length).toBe(1);
    });

    it('treats barrel and unknown imports as React', () => {
        const src = `---\nimport { TradesDirectory } from '@/c/TradesDirectory.client';\n---\n<TradesDirectory x={<B />} client:idle />`;
        expect(findJsxPropsToReact({ source: src }).length).toBe(1);
    });

    it.each([
        [
            'plain data props',
            `<EmptyState icon="lock" action={{ href: '/a', label: 'b' }} title={t('k', 'a < b')} />`
        ],
        ['comparison and generics', `<EmptyState n={a < b ? 1 : 2} v={fn<string>(x)} />`],
        ['JSX inside a string', `<EmptyState title={'<b>bold</b>'} />`],
        ['JSX as children', `<EmptyState><Icon /></EmptyState>`]
    ])('does not flag %s', (_name, tpl) => {
        expect(findJsxPropsToReact({ source: wrap(tpl) })).toEqual([]);
    });

    it('does not flag props of Astro components', () => {
        const src = `---\nimport Card from '@/c/Card.astro';\n---\n<Card icon={<Icon />} />`;
        expect(findJsxPropsToReact({ source: src })).toEqual([]);
    });

    it('containsJsx ignores generics and comparisons', () => {
        expect(containsJsx({ expression: 'a<b' })).toBe(false);
        expect(containsJsx({ expression: 'cond ? <A /> : null' })).toBe(true);
    });
});
