/**
 * HOS-3785 (AC-F7b-4.8): a change that cannot be recorded is not made, and a lost result
 * leaves the intent behind.
 */
import { CreateAuditLogEntrySchema } from '@repo/schemas';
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
import { asText, buildAuditedApp, SECRET_BODY } from '../helpers/admin-mutation-audit-app';

const INTENT_ID = '55555555-5555-4555-8555-555555555555';
const rows = () => register.recordEntry.mock.calls.map(([input]) => input.data);
const isIntent = (data: { statusCode: number | null }): boolean => data.statusCode === null;
const databaseError = () => new Error(`Failed query, params: ${Object.values(SECRET_BODY)}`);

/** What Sentry and the log were told, once. */
const told = (): string => {
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    return asText(
        ...(vi.mocked(Sentry.captureException).mock.calls[0] ?? []),
        ...vi.mocked(apiLogger.error).mock.calls
    );
};

describe('admin mutation audit: intent and result (HOS-3785)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        register.recordEntry.mockImplementation(async ({ data }) => {
            CreateAuditLogEntrySchema.parse(data);
            return { id: isIntent(data) ? INTENT_ID : crypto.randomUUID() };
        });
    });

    it('writes the intent before the handler and joins the result to it, with no value', async () => {
        const handler = vi.fn(async () => {
            expect(rows()).toHaveLength(1);
            return { got: [] };
        });
        const { send } = buildAuditedApp({ route: { handler } });

        expect((await send({ body: SECRET_BODY })).status).toBe(200);

        const [intent, result] = rows();
        expect(rows()).toHaveLength(2);
        expect(handler).toHaveBeenCalledOnce();
        expect(intent).toMatchObject({ statusCode: null, intentId: null });
        expect(result).toMatchObject({ statusCode: 200, intentId: INTENT_ID });
        for (const key of ['eventType', 'actorId', 'entity', 'action', 'targetId', 'path']) {
            expect(intent[key]).toBeTruthy();
            expect(result[key]).toBe(intent[key]);
        }
        expect(intent.changedFields).toEqual(['email', 'password']);
        for (const value of Object.values(SECRET_BODY)) {
            expect(asText(...rows())).not.toContain(value);
        }
    });

    it('does not make a change whose intent cannot be written: 503', async () => {
        const handler = vi.fn(async () => ({ got: [] }));
        const { send } = buildAuditedApp({ route: { handler } });
        register.recordEntry.mockRejectedValue(databaseError());

        const response = await send({ body: SECRET_BODY });

        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({
            success: false,
            error: { code: 'SERVICE_UNAVAILABLE', reason: 'ADMIN_AUDIT_UNAVAILABLE' }
        });
        expect(handler).not.toHaveBeenCalled();
        expect(rows()).toHaveLength(1);
        const report = told();
        expect(report).toContain('PATCH /api/v1/admin/clients/:id');
        for (const value of Object.values(SECRET_BODY)) expect(report).not.toContain(value);
    });

    it('keeps the answer when only the result cannot be written', async () => {
        const { send } = buildAuditedApp();
        register.recordEntry.mockImplementation(async ({ data }) => {
            if (isIntent(data)) return { id: INTENT_ID };
            throw databaseError();
        });

        const response = await send({ body: SECRET_BODY });

        expect(response.status).toBe(200);
        expect(await response.text()).toContain(SECRET_BODY.email);
        const report = told();
        expect(report).toContain('"step":"result"');
        for (const value of Object.values(SECRET_BODY)) expect(report).not.toContain(value);
    });

    it('leaves the intent alone when the process is cut before the result', async () => {
        let reached: () => void = () => undefined;
        const inHandler = new Promise<void>((resolve) => {
            reached = resolve;
        });
        const { send } = buildAuditedApp({
            route: {
                handler: () => {
                    reached();
                    return new Promise(() => undefined);
                }
            }
        });

        void send({ body: { name: 'Ana' } });
        await inHandler;

        expect(rows()).toMatchObject([{ statusCode: null, changedFields: ['name'] }]);
    });

    it('keeps the intent of a change that ended in 500', async () => {
        const { send } = buildAuditedApp({
            route: {
                handler: async () => {
                    throw new Error('rolled back');
                }
            }
        });

        expect((await send({ body: {} })).status).toBe(500);
        expect(rows()).toMatchObject([
            { statusCode: null },
            { statusCode: 500, intentId: INTENT_ID }
        ]);
    });

    it('leaves in the intent what was sent and in the result what changed', async () => {
        const { send } = buildAuditedApp({
            route: {
                handler: async (c) => {
                    setAuditChangedFields(c, ['name']);
                    return { got: [] };
                }
            }
        });

        await send({ body: { name: 'Ana', email: 'a' } });

        expect(rows()).toMatchObject([
            { changedFields: ['name', 'email'] },
            { changedFields: ['name'] }
        ]);
    });

    it('declares that it records the intent', () => {
        const found = buildAuditedApp()
            .app.routes.map((route) => readAdminMutationAuditDescriptor(route))
            .filter(Boolean);
        expect(found).toMatchObject([{ recordsIntent: true }]);
    });
});
