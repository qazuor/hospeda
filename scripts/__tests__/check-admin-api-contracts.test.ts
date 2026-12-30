import { describe, expect, it } from 'vitest';
import { reviewAdminQueries } from '../check-admin-api-contracts.js';

const route = '/api/v1/admin/widgets';
const contract = { method: 'GET', path: route, documented: true, query: ['state'] };
const file = 'apps/admin/src/widgets.ts';
const scan = (source: string, entries: ReturnType<typeof reviewAdminQueries>['debt'] = []) =>
    reviewAdminQueries({
        files: [{ file, source }],
        routes: [contract],
        contracts: [contract],
        entries
    });

describe('admin API query contracts', () => {
    it('rejects an invented literal, and allows documented and standard keys', () => {
        const result = scan(`fetchApi({ path: '${route}?state=on&page=1&invented=yes' });`);
        expect(result.errors).toEqual([expect.stringContaining('invented')]);
    });

    it('reads same-file URLSearchParams object keys and set calls, including dynamic keys', () => {
        const result = scan(`
            const params = new URLSearchParams({ state: value, misspelled: value });
            params.set('badSetter', 'x');
            params.set(runtimeKey, 'x');
            fetchApi({ path: \`${route}?\${params}\` });
        `);
        expect(result.debt).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ query: 'misspelled' }),
                expect.objectContaining({ query: 'badSetter' }),
                expect.objectContaining({ query: 'runtimeKey', reason: 'query key is dynamic' })
            ])
        );
    });

    it.each([
        ['reads the keys of a builder of the same function', '', `\${params}`, []],
        ['accepts its toString()', '', `\${params.toString()}`, []],
        ['still reports its unknown keys', "params.set('typo', 'x');", `\${params}`, ['typo']],
        [
            'reports a builder that another function can fill',
            'fill(params);',
            `\${params}`,
            [`\${*}`]
        ],
        ['reports a builder with another name', 'fill({ params });', `\${params}`, [`\${*}`]],
        ['reports what is added after the builder', '', `\${params}&\${more}`, [`\${*}`]],
        ['reports a query that is not the builder', '', `\${other}`, [`\${*}`]]
    ])('%s', (_name, body, query, expected) => {
        const { debt } = scan(`function load() {
            const params = new URLSearchParams();
            params.set('state', 'on');
            ${body}
            return fetchApi({ path: \`${route}?${query}\` });
        }`);
        expect([...new Set(debt.map((entry) => entry.query))]).toEqual(expected);
    });

    it('reports interpolated query names and rejects stale annotations', () => {
        const source = `fetchApi({ path: \`${route}?\${runtimeKey}=x\` });`;
        const fresh = scan(source);
        expect(fresh.errors).toEqual([expect.stringContaining('query key is dynamic')]);
        expect(scan(source, fresh.debt).errors).toEqual([]);
        expect(scan(`fetchApi({ path: '${route}?state=on' });`, fresh.debt).errors).toEqual([
            expect.stringContaining('stale query exception')
        ]);
    });

    it('compares filterBarConfig keys to its API endpoint', () => {
        const result = scan(
            `const listing = { apiEndpoint: '${route}', filterBarConfig: { filters: [{ paramKey: 'state' }, { paramKey: 'missingFilter' }] } };`
        );
        expect(result.errors).toEqual([expect.stringContaining('missingFilter')]);
    });

    it('compares the keys a range filter really sends, not its label key', () => {
        const range = (to: string) =>
            scan(
                `const listing = { apiEndpoint: '${route}', filterBarConfig: { filters: [{ paramKey: 'since', type: 'date-range', paramKeyFrom: 'state', paramKeyTo: '${to}' }] } };`
            ).errors;
        expect(range('state')).toEqual([]);
        expect(range('untilTypo')).toEqual([expect.stringContaining('untilTypo')]);
    });

    it('keeps builders with the same name in two functions apart', () => {
        const other = '/api/v1/admin/gadgets';
        const gadget = { method: 'GET', path: other, documented: true, query: ['size'] };
        const review = (size: string) =>
            reviewAdminQueries({
                files: [
                    {
                        file,
                        source: `
                            async function widgets() {
                                const params = new URLSearchParams();
                                params.set('state', 'on');
                                return fetchApi({ path: \`${route}?\${params.toString()}\` });
                            }
                            async function gadgets() {
                                const params = new URLSearchParams({ ${size}: 'x' });
                                return fetchApi({ path: \`${other}?\${params.toString()}\` });
                            }`
                    }
                ],
                routes: [contract, gadget],
                contracts: [contract, gadget],
                entries: []
            }).debt.filter(({ reason }) => reason === 'filter is not in the route contract');
        expect(review('size')).toEqual([]);
        expect(review('sizeTypo')).toEqual([
            expect.objectContaining({ route: other, query: 'sizeTypo' })
        ]);
    });

    it('reports a builder that it cannot link to a call instead of dropping it', () => {
        const result = scan(`
            function first() { const params = new URLSearchParams({ state: 'x' }); return params; }
            function second() { const params = new URLSearchParams({ lost: 'x' }); return params; }
            fetchApi({ path: \`${route}?\${first()}\` });
        `);
        expect(result.debt).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    query: 'lost',
                    reason: 'query builder is not linked to a call'
                })
            ])
        );
    });
});
