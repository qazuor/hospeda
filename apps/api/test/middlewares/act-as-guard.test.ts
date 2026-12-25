/**
 * HOS-354 §6.4: what an operator inside a customer's account may do.
 */
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { type ActAsClass, declareActAs, readActAsClass } from '../../src/middlewares/act-as-class';
import { ACT_AS_CONFIRM_HEADER, actAsGuard } from '../../src/middlewares/act-as-guard';
import type { ActAsContext } from '../../src/types/act-as';

const ACCESS: ActAsContext = {
    accessSessionId: '11111111-1111-4111-8111-111111111111',
    operatorId: '22222222-2222-4222-8222-222222222222',
    subjectId: '33333333-3333-4333-8333-333333333333',
    expiresAt: new Date('2030-01-01T00:00:00Z'),
    unclaimed: false
};

/** App with the guard mounted globally and one route per case. */
function buildApp({
    inside,
    unclaimed = false
}: {
    readonly inside: boolean;
    readonly unclaimed?: boolean;
}) {
    const ran: string[] = [];
    const app = new Hono<{ Variables: { actAs?: ActAsContext } }>();
    app.use(async (c, next) => {
        if (inside) c.set('actAs', { ...ACCESS, unclaimed });
        await next();
    });
    app.use(actAsGuard());
    const add = (method: string, path: string, actAs?: ActAsClass) =>
        app.on(method, [path], ...(actAs ? [declareActAs(actAs)] : []), (c) => {
            ran.push(`${method} ${path}`);
            return c.json({ ok: true });
        });
    add('PATCH', '/api/v1/protected/things/:id', 'ALLOW');
    add('POST', '/api/v1/protected/things/:id/publish', 'CONFIRM');
    add('POST', '/api/v1/protected/things/:id/purge', 'DENY');
    add('POST', '/api/v1/protected/things/undeclared');
    add('GET', '/api/v1/protected/things/:id');
    add('GET', '/api/v1/protected/oauth/callback', 'DENY');
    add('GET', '/api/v1/admin/users');
    add('PATCH', '/api/v1/admin/users/:id', 'ALLOW');
    app.all('/api/auth/*', (c) => {
        ran.push(`${c.req.method} ${c.req.path}`);
        return c.json({ ok: true });
    });
    const nested = new Hono();
    nested.onError((_error, c) => c.json({ ok: false }, 500));
    nested.patch('/item', declareActAs('ALLOW'), (c) => c.json({ ok: true }));
    app.route('/nested', nested);
    return { app, ran };
}

describe('actAsGuard inside an account nobody claimed (§6.7)', () => {
    it('publishes nothing, not even confirmed, and still lets the operator prepare it', async () => {
        const { app, ran } = buildApp({ inside: true, unclaimed: true });
        const headers = { [ACT_AS_CONFIRM_HEADER]: 'true' };

        const publish = await app.request('/api/v1/protected/things/1/publish', {
            method: 'POST',
            headers
        });
        const edit = await app.request('/api/v1/protected/things/1', { method: 'PATCH' });

        expect(publish.status).toBe(403);
        expect(await publish.json()).toMatchObject({ error: { reason: 'ACCOUNT_UNCLAIMED' } });
        expect(edit.status).toBe(200);
        expect(ran).toEqual(['PATCH /api/v1/protected/things/:id']);
    });
});

describe('actAsGuard inside a customer account', () => {
    it.each([
        ['PATCH', '/api/v1/protected/things/1', 200],
        ['GET', '/api/v1/protected/things/1', 200],
        ['PATCH', '/nested/item', 200],
        ['GET', '/api/auth/get-session', 200],
        ['POST', '/api/auth/sign-out', 200],
        ['POST', '/api/v1/protected/things/1/purge', 403],
        ['POST', '/api/v1/protected/things/undeclared', 403],
        ['GET', '/api/v1/protected/oauth/callback', 403],
        ['GET', '/api/v1/admin/users', 403],
        ['PATCH', '/api/v1/admin/users/1', 403],
        ['GET', '/api/auth/list-sessions', 403],
        ['POST', '/api/auth/change-email', 403],
        ['POST', '/api/auth/get-session', 403],
        ['POST', '/not/a/route', 403]
    ])('%s %s answers %i', async (method, path, status) => {
        const { app, ran } = buildApp({ inside: true });

        const response = await app.request(path, { method });

        expect(response.status).toBe(status);
        if (status === 403) {
            expect(ran).toEqual([]);
            expect(await response.json()).toMatchObject({
                success: false,
                error: { code: 'FORBIDDEN', reason: 'ACT_AS_FORBIDDEN' }
            });
        }
    });

    it('answers 409 to a CONFIRM route without the header and changes nothing', async () => {
        const { app, ran } = buildApp({ inside: true });

        const response = await app.request('/api/v1/protected/things/1/publish', {
            method: 'POST'
        });

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { code: 'CONFLICT', reason: 'ACT_AS_CONFIRMATION_REQUIRED' }
        });
        expect(ran).toEqual([]);
    });

    it('runs a CONFIRM route once the header confirms it', async () => {
        const { app } = buildApp({ inside: true });

        const response = await app.request('/api/v1/protected/things/1/publish', {
            method: 'POST',
            headers: { [ACT_AS_CONFIRM_HEADER]: 'true' }
        });

        expect(response.status).toBe(200);
    });

    it('never lets the header open a DENY route', async () => {
        const { app } = buildApp({ inside: true });

        const response = await app.request('/api/v1/protected/things/1/purge', {
            method: 'POST',
            headers: { [ACT_AS_CONFIRM_HEADER]: 'true' }
        });

        expect(response.status).toBe(403);
    });
});

describe('actAsGuard with a normal session', () => {
    it('changes nothing', async () => {
        const { app } = buildApp({ inside: false });

        for (const [method, path] of [
            ['POST', '/api/v1/protected/things/1/purge'],
            ['POST', '/api/v1/protected/things/undeclared'],
            ['POST', '/api/v1/protected/things/1/publish'],
            ['GET', '/api/v1/admin/users']
        ] as const) {
            expect((await app.request(path, { method })).status).toBe(200);
        }
    });
});

describe('readActAsClass', () => {
    it('reads nothing from a handler that declares nothing', () => {
        expect(readActAsClass({ handler: () => undefined })).toBeUndefined();
        expect(readActAsClass({ handler: undefined })).toBeUndefined();
    });
});
