import { describe, expect, it } from 'vitest';
import {
    compareUnresolved,
    extractApiCalls,
    findMethodViolations,
    findStaleExceptions,
    findViolations,
    isRegistered,
    loadRegisteredRoutes,
    loadUnresolvedEntries,
    reviewAdminCalls,
    scanRepository
} from '../check-api-calls-registered.js';
import { readAdminApiCalls } from '../lib/admin-api-calls.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const routes = loadRegisteredRoutes();
const webFile = 'apps/web/src/lib/api/endpoints-protected.ts';
const adminFile = 'apps/admin/src/features/billing-notification-logs/hooks.ts';

describe('TEST:B13a:23 — guard: no client calls a route the API does not register (AC:B13a:24)', () => {
    it('extracts path templates, fetchApi paths and prefixed fetch templates', () => {
        const source = [
            "const PROTECTED = '/api/v1/protected';",
            "const BASE = '/api/v1/public';",
            'const a = { path: `${PROTECTED}/price-alerts` };',
            "fetchApi({ path: '/api/v1/admin/users' });",
            'fetch(`${getApiUrl()}/api/v1/public/amenities?${q}`);',
            '// fetch(`/api/v1/admin/deleted`);',
            '/* fetch(`/api/v1/admin/deleted-again`); */'
        ].join('\n');
        expect(extractApiCalls({ file: webFile, source })).toEqual([
            { file: webFile, line: 3, route: '/api/v1/protected/price-alerts' },
            { file: webFile, line: 4, route: '/api/v1/admin/users' },
            { file: webFile, line: 5, route: '/api/v1/public/amenities' }
        ]);
    });

    it('matches params, call wildcards, query-free paths and explicit prefix wildcards', () => {
        const registered = [
            { method: 'GET', path: '/api/v1/admin/users/:id' },
            { method: 'GET', path: '/api/auth/*' }
        ];
        expect(isRegistered({ route: '/api/v1/admin/users/${id}?x=1', routes: registered })).toBe(
            true
        );
        expect(isRegistered({ route: '/api/v1/admin/users/1', routes: registered })).toBe(true);
        expect(isRegistered({ route: '/api/auth/session/current', routes: registered })).toBe(true);
        expect(isRegistered({ route: '/api/v1/admin/users/1/more', routes: registered })).toBe(
            false
        );
    });

    it('catches the planted web billingApi.purchaseAddon route with file and line', () => {
        const source = [
            "const PROTECTED = '/api/v1/protected';",
            'const billingApi = { purchaseAddon() {',
            '  return apiClient.postProtected({ path: `${PROTECTED}/billing/addons/purchase` });',
            '} };'
        ].join('\n');
        const calls = extractApiCalls({ file: webFile, source });
        expect(findViolations({ calls, routes })).toEqual([
            { file: webFile, line: 3, route: '/api/v1/protected/billing/addons/purchase' }
        ]);
    });

    it('catches the planted admin fetchApi to removed billing', () => {
        const source = [
            'const params = new URLSearchParams();',
            'fetchApi({ path: `/api/v1/admin/billing/notifications?${params.toString()}` });'
        ].join('\n');
        const calls = extractApiCalls({ file: adminFile, source });
        expect(findViolations({ calls, routes })).toEqual([
            { file: adminFile, line: 2, route: '/api/v1/admin/billing/notifications' }
        ]);
    });

    it('finds a stale exception when its source call disappears', () => {
        expect(
            findStaleExceptions({
                calls: [],
                known: [
                    {
                        file: webFile,
                        method: 'GET',
                        route: '/api/v1/public/plans',
                        owner: 'unknown',
                        reason: 'fixture'
                    }
                ]
            })
        ).toEqual([
            {
                file: webFile,
                method: 'GET',
                route: '/api/v1/public/plans',
                owner: 'unknown',
                reason: 'fixture'
            }
        ]);
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:api-calls-registered' }))(
        'scans the real repository and finds no new or stale calls',
        () => {
            const { files, calls, admin } = scanRepository();
            expect(files.length).toBeGreaterThan(100);
            expect(calls.length).toBeGreaterThan(100);
            expect(findViolations({ calls, routes })).toEqual([]);
            expect(findStaleExceptions({ calls })).toEqual([]);
            expect(admin.read).toBeGreaterThan(400);
            expect(admin.calls.length).toBeGreaterThan(400);
            expect(reviewAdminCalls({ admin, routes, entries: loadUnresolvedEntries() })).toEqual(
                []
            );
        }
    );
});

describe('HOS-3966 — the admin calls are compared with their method (AC-F1-10.1)', () => {
    const file = 'apps/admin/src/features/x/hooks.ts';
    const review = ({
        source,
        entries = []
    }: {
        readonly source: string;
        readonly entries?: Parameters<typeof reviewAdminCalls>[0]['entries'];
    }) => {
        const registered = [
            { method: 'PUT', path: '/api/v1/admin/things/:id' },
            { method: 'GET', path: '/api/v1/admin/things' }
        ];
        const admin = readAdminApiCalls({ files: [{ file, source }], routes: registered });
        return reviewAdminCalls({ admin, routes: registered, entries });
    };
    const dynamic = [
        'export function send(method: string) {',
        "    return fetchApi({ path: '/api/v1/admin/things', method });",
        '}'
    ].join('\n');
    const entry = {
        file,
        method: 'method',
        route: '/api/v1/admin/things',
        reason: 'the method comes from the row the user picks'
    };

    it('fails on a PATCH to a route that only has PUT, naming file, method and route', () => {
        const source =
            "export const save = (id: string) =>\n    fetchApi({ path: `/api/v1/admin/things/${id}`, method: 'PATCH' });";
        expect(review({ source })).toEqual([
            `${file}:2 — PATCH /api/v1/admin/things/\${*} — the API has no route with that method and path`
        ]);
        expect(review({ source: source.replace('PATCH', 'PUT') })).toEqual([]);
    });

    it('fails on a call whose method is not known until it is written down', () => {
        const [line, ...rest] = review({ source: dynamic });
        expect(rest).toEqual([]);
        expect(line).toContain(`${file}:2 — method /api/v1/admin/things — cannot be compared`);
        expect(line).toContain('unknown method');
        expect(review({ source: dynamic, entries: [entry] })).toEqual([]);
    });

    it('fails on an entry whose call is gone', () => {
        const source = "fetchApi({ path: '/api/v1/admin/things' });";
        expect(review({ source, entries: [entry] })).toEqual([
            `stale entry in scripts/guards/admin-api-calls-unresolved.json: ${file} — method /api/v1/admin/things`
        ]);
    });

    it('fails on an entry without a reason', () => {
        expect(review({ source: dynamic, entries: [{ ...entry, reason: '  ' }] })).toEqual([
            `entry without a reason: ${file} — method /api/v1/admin/things`
        ]);
    });

    it('fails when it reads no call', () => {
        expect(review({ source: 'export const nothing = 1;' })).toEqual([
            'No admin call was read.'
        ]);
    });

    it('takes one entry for each call, so a second one like it is not covered', () => {
        const call = { file, line: 2, method: 'method', route: '/r', problem: 'unknown method' };
        const one = { file, method: 'method', route: '/r', reason: 'fixture' };
        expect(
            compareUnresolved({ unresolved: [call, { ...call, line: 9 }], entries: [one] })
        ).toEqual({ unlisted: [{ ...call, line: 9 }], stale: [] });
        expect(compareUnresolved({ unresolved: [call], entries: [one, one] })).toEqual({
            unlisted: [],
            stale: [one]
        });
    });

    it('lets a known exception through only with its method', () => {
        const call = { file, line: 1, method: 'POST', route: '/api/v1/admin/gone' };
        const known = [{ ...call, owner: 'HOS-1', reason: 'fixture' }];
        expect(findMethodViolations({ calls: [call], routes, known })).toEqual([]);
        const other = { ...call, method: 'DELETE' };
        expect(findMethodViolations({ calls: [other], routes, known })).toEqual([other]);
    });
});
