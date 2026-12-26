/**
 * Unit tests for `buildRouteContracts` (HOS-3967, F1.82a, AC-F1-10.2).
 *
 * A synthetic `OpenAPIHono` app registers five admin routes — one per schema
 * shape the contracts must read (list, object, strict body, component
 * reference, union) — plus one non-admin route the contracts must ignore. The
 * manifest passed to the builder names all of them plus a route OpenAPI never
 * rendered, which must come out as `documented: false`. The real app's full
 * document is exercised by `test/routes/openapi-doc-generation.test.ts`; these
 * cases pin the READING rules.
 */

import { createRoute, OpenAPIHono } from '@hono/zod-openapi';
import { describe, expect, it } from 'vitest';
import {
    buildRouteContracts,
    type OpenApiDocumentSource,
    type RouteContract,
    type RouteManifest,
    type SchemaContract
} from '../../src/utils/build-route-contracts';
import { z } from '../../src/utils/zod';

const STRING: SchemaContract = { kind: 'scalar', type: 'string' };

/** A loose object contract whose keys are all required. */
function objectOf(properties: Record<string, SchemaContract>): SchemaContract {
    const keys = Object.keys(properties).sort();
    return { kind: 'object', keys, required: keys, strict: false, properties };
}

/** The contract of one route described by a hand-written OpenAPI operation. */
function contractOf(input: {
    readonly path?: string;
    readonly body?: unknown;
    readonly response?: unknown;
    readonly schemas?: Record<string, unknown>;
}): RouteContract {
    const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
    const app: OpenApiDocumentSource = {
        getOpenAPIDocument: () => ({
            paths: {
                [input.path ?? '/api/v1/admin/x']: {
                    post: {
                        ...(input.body === undefined ? {} : { requestBody: json(input.body) }),
                        responses: { 200: json(input.response) }
                    }
                }
            },
            components: { schemas: input.schemas ?? {} }
        })
    };
    const [contract] = buildRouteContracts({ app, manifest: { routes: [] } });
    if (!contract) throw new Error('the route must have a contract');
    return contract;
}

/** The envelope almost every admin route answers in. */
const envelope = (data: unknown) => ({
    type: 'object',
    properties: { success: { type: 'boolean' }, data },
    required: ['success', 'data']
});

function makeApp(): OpenAPIHono {
    const app = new OpenAPIHono();

    app.openapi(
        createRoute({
            method: 'get',
            path: '/api/v1/admin/widgets',
            request: {
                query: z.object({
                    state: z.string().optional(),
                    limit: z.string().optional()
                })
            },
            responses: {
                200: {
                    content: { 'application/json': { schema: z.array(z.string()) } },
                    description: 'widget names'
                }
            }
        }),
        (c) => c.json(['one', 'two'], 200)
    );

    app.openapi(
        createRoute({
            method: 'post',
            path: '/api/v1/admin/widgets',
            request: {
                body: {
                    content: {
                        'application/json': {
                            schema: z.object({
                                name: z.string(),
                                note: z.string().optional()
                            })
                        }
                    }
                }
            },
            responses: {
                200: {
                    content: {
                        'application/json': {
                            schema: z.object({ id: z.string(), name: z.string() })
                        }
                    },
                    description: 'created widget'
                }
            }
        }),
        (c) => c.json({ id: 'w1', name: 'Widget' }, 200)
    );

    app.openapi(
        createRoute({
            method: 'post',
            path: '/api/v1/admin/widgets/strict',
            request: {
                body: {
                    content: {
                        'application/json': { schema: z.strictObject({ level: z.number() }) }
                    }
                }
            },
            responses: {
                200: {
                    content: {
                        'application/json': { schema: z.object({ ok: z.boolean() }) }
                    },
                    description: 'acknowledgement'
                }
            }
        }),
        (c) => c.json({ ok: true }, 200)
    );

    const WidgetSchema = z
        .object({ id: z.string() })
        .openapi('AdminWidget', { description: 'the widget component' });

    app.openapi(
        createRoute({
            method: 'get',
            path: '/api/v1/admin/widgets/{wid}',
            request: {
                params: z.object({
                    wid: z.string().openapi({ param: { name: 'wid', in: 'path' } })
                })
            },
            responses: {
                200: {
                    content: { 'application/json': { schema: WidgetSchema } },
                    description: 'one widget'
                }
            }
        }),
        (c) => c.json({ id: c.req.param('wid') }, 200)
    );

    app.openapi(
        createRoute({
            method: 'get',
            path: '/api/v1/admin/widgets-status',
            responses: {
                200: {
                    content: {
                        'application/json': {
                            schema: z.union([
                                z.object({ a: z.string() }),
                                z.object({ b: z.number() })
                            ])
                        }
                    },
                    description: 'status in one of two shapes'
                }
            }
        }),
        (c) => c.json({ a: 'ready' }, 200)
    );

    app.openapi(
        createRoute({
            method: 'get',
            path: '/api/v1/public/ping',
            responses: {
                200: {
                    content: {
                        'application/json': { schema: z.object({ pong: z.boolean() }) }
                    },
                    description: 'liveness'
                }
            }
        }),
        (c) => c.json({ pong: true }, 200)
    );

    return app;
}

const MANIFEST: RouteManifest = {
    routes: [
        { method: 'GET', path: '/api/v1/admin/widgets' },
        { method: 'POST', path: '/api/v1/admin/widgets' },
        { method: 'POST', path: '/api/v1/admin/widgets/strict' },
        { method: 'GET', path: '/api/v1/admin/widgets/:wid' },
        { method: 'GET', path: '/api/v1/admin/widgets-status' },
        { method: 'POST', path: '/api/v1/admin/only-in-manifest' },
        { method: 'GET', path: '/api/v1/public/ping' }
    ]
};

function findContract(contracts: readonly RouteContract[], method: string, path: string) {
    const contract = contracts.find((entry) => entry.method === method && entry.path === path);
    expect(contract, `${method} ${path} must be in the contracts`).toBeDefined();
    return contract as RouteContract;
}

describe('buildRouteContracts (HOS-3967)', () => {
    it('lists one contract per admin route, sorted by path then method, ignoring other surfaces', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        const manifestOnly = contracts.filter((entry) => !entry.documented);
        expect(contracts.length).toBe(5 + manifestOnly.length);
        expect(contracts.every((entry) => entry.path.startsWith('/api/v1/admin/'))).toBe(true);
        const paths = contracts.map((entry) => entry.path);
        expect([...paths].sort()).toEqual(paths);
        expect(contracts.some((entry) => entry.path === '/api/v1/public/ping')).toBe(false);
    });

    it('reads the query parameter names the route filters by', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        expect(findContract(contracts, 'GET', '/api/v1/admin/widgets').query).toEqual([
            'limit',
            'state'
        ]);
    });

    it('reads an array response as an array of item contracts', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        const response = findContract(contracts, 'GET', '/api/v1/admin/widgets').response;
        expect(response).toEqual({
            kind: 'array',
            items: { kind: 'scalar', type: 'string' }
        });
    });

    it('reads an object response with keys and required names', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        const response = findContract(contracts, 'POST', '/api/v1/admin/widgets').response;
        expect(response).toEqual({
            kind: 'object',
            keys: ['id', 'name'],
            required: ['id', 'name'],
            strict: false,
            properties: { id: STRING, name: STRING }
        });
    });

    it('resolves a $ref response to the component it names', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        const response = findContract(contracts, 'GET', '/api/v1/admin/widgets/:wid').response;
        expect(response).toEqual({
            kind: 'object',
            keys: ['id'],
            required: ['id'],
            strict: false,
            properties: { id: STRING }
        });
    });

    it('renders a union response as a list of variants, not a mix of keys no route accepts', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        const response = findContract(contracts, 'GET', '/api/v1/admin/widgets-status').response;
        expect(response).toEqual({
            kind: 'union',
            variants: [objectOf({ a: STRING }), objectOf({ b: { kind: 'scalar', type: 'number' } })]
        });
    });

    it('reads body keys, required subset and strict mode from additionalProperties', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        expect(findContract(contracts, 'POST', '/api/v1/admin/widgets').body).toEqual({
            kind: 'object',
            keys: ['name', 'note'],
            required: ['name'],
            strict: false,
            properties: { name: STRING, note: STRING }
        });
        expect(findContract(contracts, 'POST', '/api/v1/admin/widgets/strict').body).toEqual({
            kind: 'object',
            keys: ['level'],
            required: ['level'],
            strict: true,
            properties: { level: { kind: 'scalar', type: 'number' } }
        });
    });

    it('marks a manifest-only route as documented: false with an unreadable contract', () => {
        const contracts = buildRouteContracts({ app: makeApp(), manifest: MANIFEST });
        expect(findContract(contracts, 'POST', '/api/v1/admin/only-in-manifest')).toEqual({
            method: 'POST',
            path: '/api/v1/admin/only-in-manifest',
            documented: false,
            query: [],
            body: { kind: 'unknown' },
            response: { kind: 'unknown' }
        });
    });

    it('reads what the envelope holds, down to the items of its lists', () => {
        const item = (field: string) =>
            envelope({
                type: 'object',
                properties: {
                    items: {
                        type: 'array',
                        items: { type: 'object', properties: { [field]: { type: 'string' } } }
                    }
                }
            });
        const response = contractOf({ response: item('name') }).response;
        expect(response).toMatchObject({
            keys: ['data', 'success'],
            properties: {
                data: { properties: { items: { kind: 'array', items: { keys: ['name'] } } } }
            }
        });
        expect(contractOf({ response: item('title') }).response).not.toEqual(response);
    });

    it('stops at a component that refers back to itself', () => {
        const node = { $ref: '#/components/schemas/Node' };
        const schemas = {
            Node: {
                type: 'object',
                properties: { id: { type: 'string' }, children: { type: 'array', items: node } }
            }
        };
        expect(contractOf({ response: node, schemas }).response).toMatchObject({
            keys: ['children', 'id'],
            properties: { children: { kind: 'array', items: { kind: 'unknown' } } }
        });
    });

    it('reads the values of a record', () => {
        const record = { type: 'object', additionalProperties: { type: 'number' } };
        expect(contractOf({ response: record }).response).toMatchObject({
            kind: 'object',
            keys: [],
            strict: false,
            values: { kind: 'scalar', type: 'number' }
        });
    });

    it('reads a union body as its variants, never as a route without a body', () => {
        const variant = (field: string) => ({
            type: 'object',
            properties: { [field]: { type: 'string' } },
            required: [field]
        });
        const union: SchemaContract = {
            kind: 'union',
            variants: [objectOf({ reason: STRING }), objectOf({ note: STRING })]
        };
        const variants = [variant('reason'), variant('note')];
        expect(contractOf({ body: { oneOf: variants } }).body).toEqual(union);
        expect(contractOf({ body: { anyOf: variants } }).body).toEqual(union);
    });

    it('keeps null for the routes without a body, and unknown for a body it cannot read', () => {
        expect(contractOf({}).body).toBeNull();
        const [unnamedGet] = buildRouteContracts({
            app: { getOpenAPIDocument: () => ({}) },
            manifest: { routes: [{ method: 'GET', path: '/api/v1/admin/x' }] }
        });
        expect(unnamedGet).toMatchObject({ documented: false, body: null });
        expect(contractOf({ body: {} }).body).toEqual({ kind: 'unknown' });
        expect(contractOf({ path: '/api/v1/admin/media/upload' }).body).toEqual({
            kind: 'unknown'
        });
    });
});
