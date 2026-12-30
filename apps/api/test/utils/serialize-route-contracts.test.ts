/** The short form of `apps/api/route-contracts.json` (HOS-3965, F1.82b). */

import { describe, expect, it } from 'vitest';
import type { RouteContract, SchemaContract } from '../../src/utils/build-route-contracts';
import {
    type PublishedRouteContracts,
    serializeRouteContracts
} from '../../src/utils/serialize-route-contracts';

const text: SchemaContract = { kind: 'scalar', type: 'string' };

const route = (input: Partial<RouteContract>): RouteContract => ({
    method: 'GET',
    path: '/api/v1/admin/a',
    documented: true,
    query: [],
    body: null,
    response: { kind: 'unknown' },
    ...input
});

const publish = (contracts: readonly RouteContract[]): PublishedRouteContracts =>
    JSON.parse(serializeRouteContracts({ contracts, note: 'n' }));

describe('serializeRouteContracts', () => {
    it('should keep the names, types, optional keys, strictness and record values of an object', () => {
        const body: SchemaContract = {
            kind: 'object',
            keys: ['a', 'b'],
            required: ['a'],
            strict: true,
            properties: {
                a: { kind: 'array', items: text },
                b: { kind: 'union', variants: [text, { kind: 'unknown' }] }
            },
            values: text
        };

        expect(publish([route({ method: 'POST', body })]).routes[0]?.body).toEqual({
            object: { a: { array: 'string' }, 'b?': { union: ['string', 'unknown'] } },
            strict: true,
            values: 'string'
        });
    });

    it('should tell a route without a body from one whose body cannot be read', () => {
        const { routes } = publish([
            route({ method: 'DELETE' }),
            route({ method: 'POST', documented: false, body: { kind: 'unknown' } })
        ]);

        expect(routes).toMatchObject([
            { method: 'DELETE', documented: true, body: null },
            { method: 'POST', documented: false, body: 'unknown' }
        ]);
    });

    it('should give the same text whatever order the routes come in', () => {
        const contracts = [
            route({ path: '/api/v1/admin/a-b' }),
            route({ path: '/api/v1/admin/a/:id', method: 'PUT' }),
            route({ path: '/api/v1/admin/a/:id' }),
            route({ path: '/api/v1/admin/A' })
        ];

        expect(publish(contracts).routes.map(({ path, method }) => `${method} ${path}`)).toEqual([
            'GET /api/v1/admin/A',
            'GET /api/v1/admin/a-b',
            'GET /api/v1/admin/a/:id',
            'PUT /api/v1/admin/a/:id'
        ]);
        expect(serializeRouteContracts({ contracts, note: 'n' })).toBe(
            serializeRouteContracts({ contracts: [...contracts].reverse(), note: 'n' })
        );
    });
});
