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

const routes = [...files.keys()].filter((file) =>
    /^routes\/_authed\/.*\/(new|\$id_\.edit)\.tsx$/.test(file)
);
const inScope = routes.filter((file) =>
    /\/(partners|qr-codes|announcements|direct-emails)\//.test(file)
);
const exceptions = [
    { prefix: 'routes/_authed/social/', reason: 'Social editors are covered in phase F3.' },
    {
        prefix: 'routes/_authed/platform/feature-flags/',
        reason: 'Feature-flag editors are covered in phase F3.'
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

it('mounts the shared guard on every authenticated new/edit route except F3', () => {
    expect(routes.length).toBeGreaterThan(inScope.length);
    expect(
        missingGuards({
            routes: routes.filter(
                (file) => !exceptions.some(({ prefix }) => file.startsWith(prefix))
            )
        })
    ).toEqual([]);
});
