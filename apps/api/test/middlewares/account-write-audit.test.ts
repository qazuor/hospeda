/**
 * HOS-354 §6.5: the owner is never delayed by the register, and an operator never
 * writes without it (AC-19, AC-20).
 */
import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => ({
    order: [] as string[],
    record: vi.fn(),
    finish: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    AccountWriteAuditService: class {
        record = register.record;
        finish = register.finish;
    }
}));

import { accountWriteAudit, isAccountWrite } from '../../src/middlewares/account-write-audit';
import type { ActAsContext } from '../../src/types/act-as';
import { createGuestActor } from '../../src/utils/actor';

const CUSTOMER = '33333333-3333-4333-8333-333333333333';
const LISTING = '44444444-4444-4444-8444-444444444444';
const ACCESS: ActAsContext = {
    accessSessionId: '11111111-1111-4111-8111-111111111111',
    operatorId: '22222222-2222-4222-8222-222222222222',
    subjectId: CUSTOMER,
    expiresAt: new Date('2030-01-01T00:00:00Z'),
    unclaimed: false
};
const PATH = `/api/v1/protected/venues/${LISTING}`;

function buildApp(who: 'owner' | 'operator' | 'guest') {
    // biome-ignore lint/suspicious/noExplicitAny: minimal context for a middleware test
    const app = new Hono<any>();
    app.use(async (c, next) => {
        c.set(
            'actor',
            who === 'guest' ? createGuestActor() : { id: CUSTOMER, roles: [], permissions: [] }
        );
        if (who === 'operator') c.set('actAs', ACCESS);
        await next();
    });
    app.use(accountWriteAudit());
    app.patch('/api/v1/protected/venues/:id', async (c) => {
        register.order.push('handler');
        return c.json({ got: await c.req.json() });
    });
    app.get('/api/v1/protected/venues/:id', (c) => c.json({}));
    const send = (method = 'PATCH') =>
        app.request(PATH, {
            method,
            ...(method === 'PATCH'
                ? {
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ name: 'Secret name', phone: '3442 000000' })
                  }
                : {})
        });
    return { send };
}

// The middleware imports the service lazily, and the first import is slow.
beforeAll(async () => {
    await import('@repo/service-core');
}, 60_000);

beforeEach(() => {
    register.order.length = 0;
    register.record.mockReset().mockImplementation(async () => {
        register.order.push('record');
        return { id: 'row-1' };
    });
    register.finish.mockReset().mockImplementation(async () => {
        register.order.push('finish');
    });
});

describe('accountWriteAudit', () => {
    it('records an owner write after it ran, by name only', async () => {
        const response = await buildApp('owner').send();
        await vi.waitFor(() => expect(register.record).toHaveBeenCalled());

        expect(await response.json()).toEqual({
            got: { name: 'Secret name', phone: '3442 000000' }
        });
        expect(register.order).toEqual(['handler', 'record']);
        expect(register.record).toHaveBeenCalledWith({
            actorId: CUSTOMER,
            subjectId: CUSTOMER,
            method: 'PATCH',
            path: PATH,
            route: '/api/v1/protected/venues/:id',
            targetId: LISTING,
            fields: ['name', 'phone'],
            statusCode: 200
        });
        expect(JSON.stringify(register.record.mock.calls)).not.toContain('Secret name');
    });

    it('does not break an owner write when the register fails', async () => {
        register.record.mockRejectedValue(new Error('db down'));

        expect((await buildApp('owner').send()).status).toBe(200);
    });

    it('records an operator write before it runs and stamps the result after', async () => {
        const response = await buildApp('operator').send();

        expect(response.status).toBe(200);
        expect(register.order).toEqual(['record', 'handler', 'finish']);
        expect(register.record).toHaveBeenCalledWith(
            expect.objectContaining({
                actorId: ACCESS.operatorId,
                subjectId: CUSTOMER,
                accessSessionId: ACCESS.accessSessionId,
                fields: ['name', 'phone']
            })
        );
        expect(register.record.mock.calls[0]?.[0]).not.toHaveProperty('statusCode');
        expect(register.finish).toHaveBeenCalledWith({ id: 'row-1', statusCode: 200 });
    });

    it('does not run an operator write it could not record', async () => {
        register.record.mockRejectedValue(new Error('db down'));

        const response = await buildApp('operator').send();

        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } });
        expect(register.order).toEqual([]);
    });

    it('records neither reads nor guests', async () => {
        await buildApp('owner').send('GET');
        await buildApp('guest').send();
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(register.record).not.toHaveBeenCalled();
    });
});

describe('isAccountWrite', () => {
    it.each([
        ['DELETE', '/api/v1/protected/venues/1/faqs/2', true],
        ['post', '/api/v1/protected/media/upload', true],
        ['POST', '/api/v1/protected/venues/compare', false],
        ['POST', '/api/v1/protected/user-bookmarks/check-bulk', false],
        ['POST', '/api/v1/public/contact', false],
        ['PATCH', '/api/v1/admin/venues/1', false]
    ])('%s %s is %s', (method, path, expected) => {
        expect(isAccountWrite({ method, path })).toBe(expected);
    });
});
