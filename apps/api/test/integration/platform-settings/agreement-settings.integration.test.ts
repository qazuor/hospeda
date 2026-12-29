/** Who may read and write the two agreement settings, over the mounted API (HOS-3471). */
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createProposalApp, proposalHeaders, seedStaff } from '../commercial-proposals/fixtures';

const path = '/api/v1/admin/platform-settings';
const SETTINGS = [
    [
        'billing.agreementDefaults',
        {
            defaultGraceDays: 3,
            maxChargeMinor: 500_000,
            linkExpiryDays: 7,
            applyingStaleHours: 12
        }
    ],
    ['billing.manualPaymentInstructions', { text: 'CBU 123' }]
] as const;

describe('agreement settings access (AC-9.3, AC-10.5)', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
    });
    afterAll(async () => {
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const request = (input: {
        readonly method: string;
        readonly key: string;
        readonly permissions: readonly PermissionEnum[];
        readonly value?: unknown;
    }) =>
        app.request(`${path}/${input.key}`, {
            method: input.method,
            headers: proposalHeaders({
                id: staffId,
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, ...input.permissions]
            }),
            ...(input.value === undefined ? {} : { body: JSON.stringify({ value: input.value }) })
        });

    it.each(SETTINGS)('answers 403 on %s without the permission', async (key, value) => {
        // Everything else the panel could grant, whatever the role.
        const permissions = Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.BILLING_MANAGE_AGREEMENTS
        );
        const read = await request({ method: 'GET', key, permissions });
        const write = await request({ method: 'PATCH', key, permissions, value });

        expect(read.status).toBe(403);
        expect(write.status).toBe(403);
    });

    it.each(SETTINGS)('reads and writes %s with only the permission', async (key, value) => {
        const permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
        const write = await request({ method: 'PATCH', key, permissions, value });
        const read = await request({ method: 'GET', key, permissions });

        expect(write.status).toBe(200);
        expect(read.status).toBe(200);
        expect((await read.json()).data.value).toEqual(value);
    });

    it('accepts an empty text and answers 400 above 2000 characters', async () => {
        const key = 'billing.manualPaymentInstructions';
        const permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
        const empty = await request({ method: 'PATCH', key, permissions, value: { text: '' } });
        const long = await request({
            method: 'PATCH',
            key,
            permissions,
            value: { text: 'a'.repeat(2001) }
        });

        expect(empty.status).toBe(200);
        expect(long.status).toBe(400);
        expect((await long.json()).error.code).toBe('VALIDATION_ERROR');
    });
});
