/**
 * HOS-4166 (AC-F2-8.1, AC-F2-8.2): a route with `effectiveFields` records the fields it wrote,
 * not the ones it was sent, and none when nothing changed.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => ({ recordEntry: vi.fn() }));

vi.mock('../../src/middlewares/admin-mutation-audit.store', (importOriginal) => importOriginal());
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    AuditLogEntryService: class {
        recordEntry = register.recordEntry;
    }
}));

import { setAuditChangedFields } from '../../src/middlewares/admin-mutation-audit';
import { buildAuditedApp } from '../helpers/admin-mutation-audit-app';

/** Sends a body whose `email` plays the control field: sent, and never written. */
const change = async ({
    handler,
    effectiveFields = ['status', 'name']
}: {
    readonly handler: (c: Context) => void;
    readonly effectiveFields?: readonly string[] | null;
}) => {
    const { send } = buildAuditedApp({
        route: {
            ...(effectiveFields && { audit: { effectiveFields } }),
            handler: async (c) => {
                handler(c);
                return { got: [] };
            }
        }
    });
    const { status } = await send({ body: { name: 'Ana', email: 'a' } });
    const [intent, result] = register.recordEntry.mock.calls.map(([input]) => input.data);
    return { status, intent, result };
};

describe('admin mutation audit, effective fields (HOS-4166)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        register.recordEntry.mockImplementation(async () => ({ id: crypto.randomUUID() }));
    });

    it('records what the handler wrote, a column that was never sent included', async () => {
        const { intent, result } = await change({
            handler: (c) => setAuditChangedFields(c, ['status'])
        });

        expect(result).toMatchObject({ statusCode: 200, changedFields: ['status'] });
        expect(intent.changedFields).toEqual(['name', 'email']);
    });

    it('drops a name the route does not declare, though it was sent', async () => {
        const { result } = await change({
            handler: (c) => setAuditChangedFields(c, ['status', 'email', 'ana@example.com'])
        });

        expect(result.changedFields).toEqual(['status']);
    });

    it.each([
        [409, ServiceErrorCode.ALREADY_EXISTS],
        [404, ServiceErrorCode.NOT_FOUND],
        [500, ServiceErrorCode.INTERNAL_ERROR]
    ] as const)('a %i keeps its status and no field', async (status, code) => {
        const outcome = await change({
            handler: () => {
                throw new ServiceError(code, 'refused');
            }
        });

        expect(outcome.status).toBe(status);
        expect(outcome.result).toMatchObject({ statusCode: status, changedFields: [] });
    });

    it('a change that wrote nothing keeps no field', async () => {
        const { result } = await change({ handler: () => undefined });

        expect(result).toMatchObject({ statusCode: 200, changedFields: [] });
    });

    it('a route without the option records what was sent, as before', async () => {
        const { result } = await change({ handler: () => undefined, effectiveFields: null });

        expect(result.changedFields).toEqual(['name', 'email']);
    });
});
