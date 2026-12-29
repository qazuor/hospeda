/**
 * HOS-3792 (AC-F7b-4.1, 4.2, 4.3): every admin change leaves who, what and which fields,
 * with its result and without a single value.
 */
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { CreateAuditLogEntrySchema, PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import * as Sentry from '@sentry/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => ({ recordEntry: vi.fn() }));

vi.mock('../../src/middlewares/admin-mutation-audit.store', (importOriginal) => importOriginal());
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    AuditLogEntryService: class {
        recordEntry = register.recordEntry;
    }
}));

import {
    readAdminMutationAuditDescriptor,
    setAuditChangedFields
} from '../../src/middlewares/admin-mutation-audit';
import { apiLogger } from '../../src/utils/logger';
import { z } from '../../src/utils/zod';
import {
    asText,
    buildAuditedApp,
    CLIENT_ID,
    OPERATOR_ID,
    SECRET_BODY
} from '../helpers/admin-mutation-audit-app';

const rows = () => register.recordEntry.mock.calls.map(([input]) => input.data);

/** The row that says how the change ended. */
const resultRow = () => rows().at(-1);

describe('admin mutation audit (HOS-3792)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        register.recordEntry.mockImplementation(async ({ data }) => {
            CreateAuditLogEntrySchema.parse(data);
            return { id: crypto.randomUUID() };
        });
    });

    it('records who, entity, action, id, fields, result and route pattern', async () => {
        const { send } = buildAuditedApp();

        const response = await send({ body: { name: 'Ana', email: 'ana@example.com' } });

        expect(response.status).toBe(200);
        expect(resultRow()).toMatchObject({
            logType: 'audit',
            eventType: 'admin.mutation',
            actorId: OPERATOR_ID,
            entity: 'clients',
            action: 'update',
            targetId: CLIENT_ID,
            changedFields: ['name', 'email'],
            statusCode: 200,
            method: 'PATCH',
            path: '/api/v1/admin/clients/:id',
            loggedAt: expect.any(Date)
        });
    });

    it('keeps the names of an email and a password, and neither value', async () => {
        const { send } = buildAuditedApp();

        const response = await send({ body: SECRET_BODY });

        expect(await response.text()).toContain(SECRET_BODY.password);
        expect(resultRow().changedFields).toEqual(['email', 'password']);
        for (const value of Object.values(SECRET_BODY)) {
            expect(asText(...rows())).not.toContain(value);
        }
    });

    it.each([
        [409, ServiceErrorCode.ALREADY_EXISTS],
        [500, ServiceErrorCode.INTERNAL_ERROR]
    ])('records a change that ended in %i', async (status, code) => {
        const { send } = buildAuditedApp({
            route: {
                handler: async () => {
                    throw new ServiceError(code, 'refused');
                }
            }
        });

        const response = await send({ body: { name: 'Ana' } });

        expect(response.status).toBe(status);
        expect(resultRow()).toMatchObject({ statusCode: status, changedFields: ['name'] });
    });

    it('records a body the schema refuses, with its 400', async () => {
        const { send } = buildAuditedApp();

        expect((await send({ body: { name: 3 } })).status).toBe(400);
        expect(resultRow()).toMatchObject({ statusCode: 400, changedFields: ['name'] });
    });

    it('does not record a key the schema does not declare: it can be a datum', async () => {
        const { send } = buildAuditedApp({
            route: { requestBody: z.looseObject({ name: z.string() }) }
        });

        await send({ body: { name: 'Ana', 'ana@example.com': true } });

        expect(resultRow().changedFields).toEqual(['name']);
        expect(asText(...rows())).not.toContain('ana@example.com');
    });

    const fields = z.object({ name: z.string().optional(), email: z.string().optional() });
    it.each([
        ['refine', fields.refine(() => true)],
        ['transform', fields.transform((value) => ({ renamed: value.name }))],
        ['preprocess', z.preprocess((value) => value, fields)],
        ['optional and default', fields.optional().default({})],
        ['union', z.union([z.object({ name: z.string() }), z.object({ email: z.string() })])],
        ['intersection', z.object({ name: z.string() }).and(z.object({ email: z.string() }))]
    ])('finds the names through %s', async (_name, requestBody) => {
        const { send } = buildAuditedApp({ route: { requestBody } });

        await send({ body: { name: 'Ana', email: 'a', extra: 1 } });

        expect(resultRow().changedFields).toEqual(['name', 'email']);
    });

    it('records no name for a free-key body or a route without a schema', async () => {
        for (const requestBody of [z.record(z.string(), z.unknown()), undefined]) {
            await buildAuditedApp({ route: { requestBody } }).send({ body: { ana: 1 } });
            expect(resultRow().changedFields).toEqual([]);
        }
    });

    it('stores at most 100 names of 64 characters', async () => {
        const names = Array.from({ length: 120 }, (_, i) => `${'n'.repeat(70)}${i}`);
        const shape = Object.fromEntries(names.map((name) => [name, z.number()]));
        const { send } = buildAuditedApp({ route: { requestBody: z.object(shape) } });

        await send({ body: Object.fromEntries(names.map((name) => [name, 1])) });

        expect(resultRow().changedFields).toHaveLength(100);
        expect(resultRow().changedFields[0]).toHaveLength(64);
    });

    it('setAuditChangedFields shortens the list and accepts declared names only', async () => {
        const { send } = buildAuditedApp({
            route: {
                handler: async (c) => {
                    setAuditChangedFields(c, ['email', 'ana@example.com']);
                    return { got: [] };
                }
            }
        });

        await send({ body: { name: 'Ana', email: 'a', password: 'b' } });

        expect(resultRow().changedFields).toEqual(['email']);
    });

    it('uses the names the route declares', async () => {
        const { send } = buildAuditedApp({
            route: {
                method: 'post',
                path: '/{jobName}',
                requestParams: { jobName: z.string() },
                audit: { entity: 'cron', action: 'run', targetParam: 'jobName' }
            }
        });

        await send({ method: 'POST', path: '/api/v1/admin/clients/nightly', body: {} });

        expect(resultRow()).toMatchObject({ entity: 'cron', action: 'run', targetId: 'nightly' });
    });

    it('takes the first UUID of the address when there is no id parameter', async () => {
        const { send } = buildAuditedApp({
            route: { path: '/{clientId}/tags', requestParams: { clientId: z.string() } }
        });

        await send({ path: `/api/v1/admin/clients/${CLIENT_ID}/tags`, body: {} });

        expect(resultRow()).toMatchObject({ targetId: CLIENT_ID, action: 'tags' });
    });

    it('does not record a read', async () => {
        const { send } = buildAuditedApp({ route: { method: 'get', requestBody: undefined } });

        expect((await send({ method: 'GET' })).status).toBe(200);
        expect(rows()).toEqual([]);
    });

    it('leaves a 403 of the permission gate to the security log', async () => {
        const { send } = buildAuditedApp({ permissions: [PermissionEnum.USER_READ_ALL] });

        expect((await send({ body: { name: 'Ana' } })).status).toBe(403);
        expect(rows()).toEqual([]);
    });

    it('answers the same when the result cannot be recorded, and tells Sentry without values', async () => {
        const { send } = buildAuditedApp();
        register.recordEntry.mockImplementation(async ({ data }) => {
            if (data.statusCode === null) return { id: crypto.randomUUID() };
            throw new Error(`Failed query: insert ... params: ${SECRET_BODY.email}`);
        });

        const response = await send({ body: SECRET_BODY });

        expect(response.status).toBe(200);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
        const [error, hint] = vi.mocked(Sentry.captureException).mock.calls[0] ?? [];
        expect(asText(hint)).toContain('PATCH /api/v1/admin/clients/:id');
        const told = asText(error, hint, ...vi.mocked(apiLogger.error).mock.calls);
        for (const value of Object.values(SECRET_BODY)) expect(told).not.toContain(value);
    });

    describe('the body still reaches the handler', () => {
        it.each([
            ['json()', async (request: Request) => JSON.stringify(await request.json())],
            ['raw text()', async (request: Request) => request.text()],
            ['raw clone()', async (request: Request) => request.clone().text()]
        ])('through %s', async (_name, read) => {
            let seen = '';
            const { send } = buildAuditedApp({
                route: {
                    // No validator in between: only the audit read the body before.
                    options: {
                        middlewares: [
                            async (c, next) => {
                                seen = await read(c.req.raw);
                                await next();
                            }
                        ]
                    },
                    requestBody: z.object({ name: z.string() }),
                    handler: async () => ({ got: [] })
                }
            });

            await send({ body: { name: 'Ana' } });

            expect(JSON.parse(seen)).toEqual({ name: 'Ana' });
            expect(resultRow().changedFields).toEqual(['name']);
        });

        it('over a real socket, as JSON and as an upload it never reads', async () => {
            const json = buildAuditedApp();
            const upload = buildAuditedApp({
                route: {
                    method: 'post',
                    path: '/{id}/photo',
                    handler: async (c) => {
                        const form = await c.req.formData();
                        const file = form.get('file') as File;
                        return { got: [String(form.get('name')), await file.text()] };
                    },
                    // Declared on purpose: the content type alone keeps the audit away.
                    requestBody: undefined
                },
                mountAt: '/api/v1/admin/photos'
            });
            json.app.route('/', upload.app);
            const server = serve({ fetch: json.app.fetch, port: 0 });
            await new Promise((resolve) => server.once('listening', resolve));
            const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
            try {
                const saved = await fetch(`${origin}/api/v1/admin/clients/${CLIENT_ID}`, {
                    method: 'PATCH',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ name: 'Ana' })
                });
                expect(await saved.text()).toContain('Ana');
                expect(resultRow().changedFields).toEqual(['name']);

                const form = new FormData();
                form.set('name', 'front');
                form.set('file', new File(['pixels'], 'a.png', { type: 'image/png' }));
                const sent = await fetch(`${origin}/api/v1/admin/photos/${CLIENT_ID}/photo`, {
                    method: 'POST',
                    body: form
                });
                expect(await sent.text()).toContain('"got":["front","pixels"]');
                expect(resultRow()).toMatchObject({ action: 'photo', changedFields: [] });
            } finally {
                await new Promise((resolve) => server.close(resolve));
            }
        });
    });

    it('describes itself, so the static guard can find it', () => {
        const { app } = buildAuditedApp({ route: { audit: { entity: 'people' } } });
        const found = app.routes
            .map((route) => readAdminMutationAuditDescriptor({ handler: route.handler }))
            .filter(Boolean);
        expect(found).toMatchObject([{ audit: { entity: 'people' } }]);
    });
});
