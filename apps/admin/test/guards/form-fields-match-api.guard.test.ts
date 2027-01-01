import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createModerationTermFormConfig } from '@/features/content-moderation/moderation-term-form.config';
import { compareFormToSchema, type FormBodyContract } from '@/lib/forms/compare-form-to-schema';
import { formRouteSchemas } from '@/lib/forms/form-route-schemas';

const { routes } = JSON.parse(
    readFileSync(new URL('../../../api/route-contracts.json', import.meta.url), 'utf8')
) as {
    routes: (FormBodyContract & { method: string; path: string; documented: boolean })[];
};
const routeRoot = fileURLToPath(new URL('../../src/routes/', import.meta.url));

it('covers every route that renders EntityCreatePageBase', () => {
    const sharedCreateRoutes = readdirSync(routeRoot, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.tsx'))
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((path) => /<EntityCreatePageBase\b/.test(readFileSync(path, 'utf8')))
        .map((path) => relative(routeRoot, path).replace(/^_authed\//, ''));
    expect(sharedCreateRoutes.sort()).toEqual(Object.keys(formRouteSchemas).sort());
});

it('covers the custom moderation edit controls using their shared field definitions', () => {
    const path = join(routeRoot, '_authed/plataforma/moderacion/terminos/$id_.edit.tsx');
    const fields = [...readFileSync(path, 'utf8').matchAll(/<form\.Field\s+name="([^"]+)"/g)].map(
        (match) => match[1]
    );
    expect(fields.sort()).toEqual(
        createModerationTermFormConfig((key) => key)
            .sections.flatMap((section) => section.fields.map(({ id }) => id))
            .sort()
    );
});

describe('AC-F1-10.7: common form fields match the API', () => {
    for (const modes of Object.values(formRouteSchemas)) {
        for (const mode of ['create', 'edit'] as const) {
            const { config, method, path, schema, transforms, exceptions } = modes[mode];
            it(`${mode}: ${method} ${path}`, () => {
                const contract = routes.find(
                    (route) => route.documented && route.method === method && route.path === path
                );
                const { differences } = compareFormToSchema({
                    config: config((key) => key),
                    entity: path,
                    mode,
                    schema,
                    contract,
                    transforms,
                    exceptions
                });
                expect(
                    differences,
                    differences
                        .map(
                            ({ entity, mode, field, kind, detail }) =>
                                `${entity} ${mode} ${field}: ${kind}${detail ? ` (${detail})` : ''}`
                        )
                        .join('\n')
                ).toEqual([]);
            });
        }
    }
});
