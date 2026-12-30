import { describe, expect, it } from 'vitest';
import { matchRoute, readAdminApiCalls } from '../lib/admin-api-calls.js';

const HOOKS = 'apps/admin/src/hooks/use-things.ts';
const SCREEN = 'apps/admin/src/routes/things.tsx';
const THINGS = '/api/v1/admin/things';

const routes = [
    { method: 'GET', path: THINGS },
    { method: 'POST', path: THINGS },
    { method: 'GET', path: `${THINGS}/:id` },
    { method: 'PUT', path: `${THINGS}/:id` },
    { method: 'DELETE', path: `${THINGS}/:id` },
    { method: 'POST', path: `${THINGS}/:id/pause` },
    { method: 'POST', path: `${THINGS}/:id/resume` }
];

/** Reads the sources and gives the calls as `METHOD route`. */
function readCalls(sources: Readonly<Record<string, string>>) {
    const files = Object.entries(sources).map(([file, source]) => ({ file, source }));
    const { read, unused, calls, unresolved } = readAdminApiCalls({ files, routes });
    return {
        read,
        unused,
        calls: calls.map(({ method, route }) => `${method} ${route}`).sort(),
        unresolved: unresolved.map(({ method, route, problem }) => ({ method, route, problem }))
    };
}

describe('HOS-3966 — readAdminApiCalls', () => {
    it.each([
        [
            'a call without method is a GET',
            `fetchApi({ path: '${THINGS}?page=1' });`,
            ['GET /api/v1/admin/things']
        ],
        [
            'a path and a method in constants',
            `const BASE = '${THINGS}';\nconst METHOD = 'POST';\nconst path = \`\${BASE}\`;\nfetchApi({ path, method: METHOD });`,
            ['POST /api/v1/admin/things']
        ],
        [
            'a method in a constant object',
            `const METHODS = { save: 'PUT' } as const;\nexport const save = (id: string) => fetchApi({ path: \`${THINGS}/\${id}\`, method: METHODS.save });`,
            ['PUT /api/v1/admin/things/${*}']
        ],
        [
            'the two sides of a ternary',
            `export const set = (id: string, on: boolean) => fetchApi({ path: \`${THINGS}/\${id}\`, method: on ? 'PUT' : 'PATCH' });`,
            ['PATCH /api/v1/admin/things/${*}', 'PUT /api/v1/admin/things/${*}']
        ],
        [
            'two ternaries on the same condition, without mixing them',
            `export const save = (id?: string) => fetchApi({ path: id ? \`${THINGS}/\${id}\` : '${THINGS}', method: id ? 'PUT' : 'POST' });`,
            ['POST /api/v1/admin/things', 'PUT /api/v1/admin/things/${*}']
        ],
        [
            'a segment and a method named by their type',
            `export const act = (id: string, action: 'pause' | 'stop') => fetchApi({ path: \`${THINGS}/\${id}/\${action}\`, method: 'POST' });`,
            ['POST /api/v1/admin/things/${*}/pause', 'POST /api/v1/admin/things/${*}/stop']
        ],
        [
            'options built apart and spread',
            `const options = { method: 'POST' } as const;\nfetchApi({ path: '${THINGS}', ...options });`,
            ['POST /api/v1/admin/things']
        ],
        [
            'the client imported as a whole',
            `import * as api from '@/lib/api/client';\napi.fetchApi({ path: '${THINGS}', method: 'POST' });`,
            ['POST /api/v1/admin/things']
        ],
        [
            'adminFetch, with the method inside init',
            `adminFetch({ url: \`\${getApiBaseUrl()}${THINGS}\`, init: { method: 'POST' } });`,
            ['POST /api/v1/admin/things']
        ]
    ])('reads %s', (_name, source, expected) => {
        expect(readCalls({ [HOOKS]: source })).toEqual({
            read: 1,
            unused: 0,
            calls: expected,
            unresolved: []
        });
    });

    it('follows a wrapper to each of its callers, in another file and under another name', () => {
        const result = readCalls({
            [HOOKS]: `export function request({ path = '', method = 'GET' }: { path?: string; method?: string }) {\n    return fetchApi({ path: \`${THINGS}\${path}\`, method });\n}`,
            [SCREEN]: `import { request as send } from '@/hooks/use-things';\nsend({});\nsend({ path: '/1', method: 'PATCH' });`
        });
        expect(result).toEqual({
            read: 1,
            unused: 0,
            calls: ['GET /api/v1/admin/things', 'PATCH /api/v1/admin/things/1'],
            unresolved: []
        });
    });

    it('reads the members of a hook factory that someone takes and counts the others', () => {
        const result = readCalls({
            [HOOKS]: `export const createHooks = ({ endpoint }: { endpoint: string }) => {\n    const useUpdate = () => (id: string) => fetchApi({ path: \`\${endpoint}/\${id}\`, method: 'PATCH' });\n    const useRestore = () => (id: string) => fetchApi({ path: \`\${endpoint}/\${id}/restore\`, method: 'POST' });\n    return { useUpdate, useRestore };\n};`,
            [SCREEN]: `import { createHooks } from '@/hooks/use-things';\nexport const { useUpdate } = createHooks({ endpoint: '${THINGS}' });`
        });
        expect(result.calls).toEqual(['PATCH /api/v1/admin/things/${*}']);
        expect(result.unresolved).toEqual([]);
        expect(result.unused).toBe(1);
    });

    it.each([
        [
            'a method that arrives from outside',
            `export const send = (method: string) => fetchApi({ path: '${THINGS}', method });`,
            { method: 'method', route: THINGS, problem: 'unknown method' }
        ],
        [
            'a path that arrives from outside',
            'export const load = (path: string) => fetchApi({ path });',
            { method: 'GET', route: 'path', problem: 'unknown path' }
        ],
        [
            'a variable that is written again',
            `let method = 'POST';\nmethod = pick();\nfetchApi({ path: '${THINGS}', method });`,
            { method: 'method', route: THINGS, problem: 'unknown method' }
        ],
        [
            'an object whose method is written later',
            `const options = { path: '${THINGS}', method: 'POST' };\noptions.method = pick();\nfetchApi(options);`,
            { method: 'options', route: 'options', problem: 'unknown path' }
        ],
        [
            'a spread of anything over the method',
            `declare const extra: any;\nfetchApi({ path: '${THINGS}', method: 'POST', ...extra });`,
            { method: "'POST'", route: `'${THINGS}'`, problem: 'unknown path' }
        ],
        [
            'options handed over whole',
            'export const send = (options: any) => fetchApi(options);',
            { method: 'options', route: 'options', problem: 'unknown path' }
        ],
        [
            'the function handed over as a value',
            'const send = fetchApi;',
            {
                method: 'fetchApi',
                route: 'send = fetchApi',
                problem: 'fetchApi is handed over as a value'
            }
        ],
        [
            'a segment that may be one of the fixed ones',
            `export const act = (id: string, action: string) => fetchApi({ path: \`${THINGS}/\${id}/\${action}\`, method: 'POST' });`,
            {
                method: 'POST',
                route: `${THINGS}/\${*}/\${*}`,
                problem: 'a segment of the path is unknown and the API only has fixed ones there'
            }
        ]
    ])('tells apart %s', (_name, source, expected) => {
        const result = readCalls({ [HOOKS]: source });
        expect(result.read).toBe(1);
        expect(result.calls).toEqual([]);
        expect(result.unresolved).toEqual([expected]);
    });

    it('reports the caller that sends the wrong method, not the wrapper', () => {
        const { calls } = readAdminApiCalls({
            files: [
                {
                    file: HOOKS,
                    source: `export const send = (method: 'PUT' | 'PATCH') => fetchApi({ path: '${THINGS}/1', method });`
                },
                {
                    file: SCREEN,
                    source: "import { send } from '@/hooks/use-things';\n\nsend('PATCH');"
                }
            ],
            routes
        });
        expect(calls).toEqual([{ file: SCREEN, line: 3, method: 'PATCH', route: `${THINGS}/1` }]);
    });

    it('does not count imports, comments or the client itself', () => {
        const client = 'apps/admin/src/lib/api/client.ts';
        expect(
            readCalls({
                [client]:
                    'export async function fetchApi(input: { path: string }) {\n    return adminFetch({ url: input.path });\n}',
                [HOOKS]: `import { fetchApi } from '@/lib/api/client';\n// fetchApi({ path: '/api/v1/admin/gone' });`
            })
        ).toEqual({ read: 0, unused: 0, calls: [], unresolved: [] });
    });
});

describe('HOS-3966 — matchRoute', () => {
    it.each([
        ['PUT', `${THINGS}/\${*}`, 'registered'],
        ['PATCH', `${THINGS}/\${*}`, 'missing'],
        ['POST', `${THINGS}/\${*}/\${*}`, 'ambiguous'],
        ['GET', `${THINGS}/1/more`, 'missing']
    ])('%s %s is %s', (method, route, expected) => {
        expect(matchRoute({ method, route, routes })).toBe(expected);
    });

    it('takes a final wildcard of the API as any path below it', () => {
        const open = [{ method: 'GET', path: '/api/auth/*' }];
        expect(
            matchRoute({ method: 'GET', route: '/api/auth/session/current', routes: open })
        ).toBe('registered');
        expect(matchRoute({ method: 'GET', route: '/api/auth', routes: open })).toBe('missing');
    });
});
