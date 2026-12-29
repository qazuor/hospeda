import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { createModuleGraph, walk } from '../helpers/mutation-error-notice/module-graph';

const src = resolve(__dirname, '../../src');
const files = new Map(
    readdirSync(src, { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file) && !/(\.test\.tsx?|\.gen\.ts)$/.test(file))
        .map((file) => [file, readFileSync(resolve(src, file), 'utf8')])
);
const graph = createModuleGraph({ files });
const guardFile = 'components/shared/UnsavedChangesGuard.tsx';

function rendersGuard({
    file,
    node,
    seen
}: {
    file: string;
    node: ts.Node;
    seen: Set<ts.Node>;
}): boolean {
    if (seen.has(node)) return false;
    seen.add(node);
    let covered = false;
    walk(node, (child) => {
        if (covered || (!ts.isJsxOpeningElement(child) && !ts.isJsxSelfClosingElement(child)))
            return;
        const { tagName } = child;
        if (!ts.isIdentifier(tagName) && !ts.isPropertyAccessExpression(tagName)) return;
        const target = graph.resolve({ file, expression: tagName });
        if (target) {
            covered = target.file === guardFile || rendersGuard({ ...target, seen });
        }
    });
    return covered;
}

/** `new.tsx`, `edit.tsx` and any `$param_.edit.tsx`, whatever the param is called. */
const isFormRoute = (file: string) =>
    /^routes\/_authed\/(.*\/)?(new|([^/]+\.)?edit)\.tsx$/.test(file);

/** Detail routes that also edit. Their name does not say so, hence the list. */
const detailEditors = [
    'routes/_authed/comunicacion/newsletter/recurrentes/$scheduleId.tsx',
    'routes/_authed/comunicacion/newsletter/campanas/$campaignId.tsx'
];
const routes = [...files.keys()].filter(
    (file) => isFormRoute(file) || detailEditors.includes(file)
);
const inScope = routes.filter((file) => /\/(partners|codigos-qr|avisos|correos)\//.test(file));
const exceptions = [
    {
        prefix: 'routes/_authed/platform/feature-flags/',
        reason: 'Feature-flag editors are covered in phase F3.'
    },
    {
        prefix: detailEditors[0],
        reason: 'Editing a schedule neither autosaves nor asks yet: left to a separate leaf.'
    },
    {
        prefix: detailEditors[1],
        reason: 'Editing a campaign autosaves after 3 s without asking: left to a separate leaf. Its guard only runs on create.'
    }
];

function missingGuards({ routes }: { routes: readonly string[] }) {
    return routes.filter(
        (file) => !rendersGuard({ file, node: graph.sourceOf(file), seen: new Set() })
    );
}

it('mounts the shared guard on the custom form routes in F1.43', () => {
    expect(inScope).toHaveLength(7);
    expect(missingGuards({ routes: inScope })).toEqual([]);
});

it('mounts the shared guard on every authenticated new/edit route except the listed ones', () => {
    expect(routes.length).toBeGreaterThan(inScope.length);
    expect(
        missingGuards({
            routes: routes.filter(
                (file) => !exceptions.some(({ prefix }) => file.startsWith(prefix))
            )
        })
    ).toEqual([]);
});

it('lists no exception without a route behind it', () => {
    expect(
        exceptions.filter(({ prefix }) => !routes.some((file) => file.startsWith(prefix)))
    ).toEqual([]);
});

it.each([
    ['routes/_authed/things/new.tsx', true],
    ['routes/_authed/things/$id_.edit.tsx', true],
    ['routes/_authed/things/$itemId.edit.tsx', true],
    ['routes/_authed/things/edit.tsx', true],
    ['routes/_authed/things/$id.tsx', false],
    ['routes/_authed/things/credit.tsx', false]
])('%s is a form route: %s', (file, expected) => {
    expect(isFormRoute(file)).toBe(expected);
});
