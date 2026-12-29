/**
 * HOS-2780 PR 4: admin routes of integration clients through the real app.
 *
 * - Reads need `INTEGRATION_CLIENT_VIEW`, mutations `INTEGRATION_CLIENT_MANAGE`.
 * - Creation and rotation reveal the key or secret once; no response (list, update,
 *   reveal) ever carries the stored hash or ciphertext.
 * - Every mutation writes an audit record, which never holds a key or a secret.
 * - Bad bodies answer 400, a missing client 404, a duplicate slug 409.
 */
import { randomUUID } from 'node:crypto';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/audit-logger')>()),
    auditLog: vi.fn()
}));

import { initApp } from '../../../src/app';
import { AuditEventType, auditLog } from '../../../src/utils/audit-logger';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { headers as mockActorHeaders } from '../plan-publication/plan-publication.helpers.js';

const BASE = '/api/v1/admin/integrations/clients';
const MANAGER = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.INTEGRATION_CLIENT_VIEW,
    PermissionEnum.INTEGRATION_CLIENT_MANAGE
];
const VIEWER = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.INTEGRATION_CLIENT_VIEW];

const suffix = randomUUID().slice(0, 8);
let app: ReturnType<typeof initApp>;
let previousMasterKey: string | undefined;

interface RevealBody {
    readonly data: {
        readonly client: Record<string, unknown> & { readonly id: string };
        readonly apiKey?: string;
        readonly signingSecret?: string;
    };
}

beforeAll(async () => {
    previousMasterKey = process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY;
    process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY =
        'integration-admin-test-master-key-0123456789ab';
    validateApiEnv();
    await testDb.setup();
    app = initApp();
});

afterAll(async () => {
    if (previousMasterKey === undefined) delete process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY;
    else process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY = previousMasterKey;
    validateApiEnv();
    await testDb.teardown();
});

beforeEach(() => {
    vi.mocked(auditLog).mockClear();
});

function send(
    method: string,
    path: string,
    permissions: PermissionEnum[],
    body?: unknown
): Promise<Response> {
    return Promise.resolve(
        app.request(path, {
            method,
            // ADMIN, not SUPER_ADMIN: SUPER_ADMIN bypasses the permission gate.
            headers: mockActorHeaders({ role: RoleEnum.ADMIN, permissions }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        })
    );
}

/** The ROUTE_MUTATION records written so far in the test. */
function mutationAudits() {
    return vi
        .mocked(auditLog)
        .mock.calls.map(([entry]) => entry)
        .filter((entry) => entry.auditEvent === AuditEventType.ROUTE_MUTATION);
}

const SECRET_FIELDS = [
    'apiKeyHash',
    'previousApiKeyHash',
    'signingSecretEnc',
    'previousSigningSecretEnc',
    'fanOutSeq'
];

describe('admin integration client routes', () => {
    it('creates, lists, updates and rotates without leaking stored credentials, auditing every mutation', async () => {
        // Act: create.
        const created = await send('POST', BASE, MANAGER, {
            slug: `crm-${suffix}`,
            name: 'CRM',
            webhookUrl: 'https://crm.example.com/hook?token=crm-create-token',
            eventTypes: ['user.created'],
            scopes: ['events:read', 'catalog:read']
        });

        // Assert
        expect(created.status).toBe(201);
        const reveal = (await created.json()) as RevealBody;
        const { apiKey, signingSecret, client } = reveal.data;
        expect(apiKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(signingSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
        for (const field of SECRET_FIELDS) expect(client).not.toHaveProperty(field);

        // Act + Assert: the list never carries the key, the secret or their stored forms.
        const list = await send('GET', BASE, VIEWER);
        expect(list.status).toBe(200);
        const listText = await list.text();
        expect(listText).toContain(client.id);
        expect(listText).not.toContain(apiKey ?? 'x');
        expect(listText).not.toContain(signingSecret ?? 'x');
        for (const field of SECRET_FIELDS) expect(listText).not.toContain(`"${field}"`);

        // Act: update, then rotate both credentials.
        const updated = await send('PATCH', `${BASE}/${client.id}`, MANAGER, {
            name: 'CRM v2',
            webhookUrl: 'https://crm.example.com/hook?token=crm-patch-token#frag'
        });
        const rotatedKey = await send('POST', `${BASE}/${client.id}/rotate-key`, MANAGER, {
            graceHours: 2
        });
        const rotatedSecret = await send('POST', `${BASE}/${client.id}/rotate-secret`, MANAGER);

        // Assert
        expect(updated.status).toBe(200);
        expect(((await updated.json()) as { data: { name: string } }).data.name).toBe('CRM v2');
        expect(rotatedKey.status).toBe(200);
        const keyBody = (await rotatedKey.json()) as RevealBody;
        expect(keyBody.data.apiKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(keyBody.data.apiKey).not.toBe(apiKey);
        expect(keyBody.data.signingSecret).toBeUndefined();
        expect(keyBody.data.client.previousApiKeyExpiresAt).not.toBeNull();
        expect(rotatedSecret.status).toBe(200);
        const secretBody = (await rotatedSecret.json()) as RevealBody;
        expect(secretBody.data.signingSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(secretBody.data.apiKey).toBeUndefined();

        // Assert: four audited mutations, none holding a credential.
        const calls = mutationAudits();
        expect(calls).toHaveLength(4);
        expect(calls.map((entry) => ('method' in entry ? entry.method : null))).toEqual([
            'POST',
            'PATCH',
            'POST',
            'POST'
        ]);
        const audited = JSON.stringify(calls);
        for (const value of [
            apiKey,
            signingSecret,
            keyBody.data.apiKey,
            secretBody.data.signingSecret
        ]) {
            expect(audited).not.toContain(value ?? 'x');
        }
        // Which client and which fields, never a value that was sent (HOS-3803).
        expect(
            calls.map((entry) => ('target' in entry ? [entry.target, entry.fieldNames] : null))
        ).toEqual([
            [{ clientId: client.id }, ['slug', 'name', 'webhookUrl', 'eventTypes', 'scopes']],
            [{ clientId: client.id }, ['name', 'webhookUrl']],
            [{ clientId: client.id }, ['graceHours']],
            [{ clientId: client.id }, []]
        ]);
        for (const value of ['crm.example.com', 'CRM', `crm-${suffix}`, 'user.created']) {
            expect(audited).not.toContain(value);
        }
    });

    it('refuses a viewer on a mutation, a bad body, a missing client and a duplicate slug', async () => {
        // Arrange
        const body = {
            slug: `dup-${suffix}`,
            name: 'Dup',
            eventTypes: ['user.created'],
            scopes: ['events:read']
        };
        expect((await send('POST', BASE, MANAGER, body)).status).toBe(201);

        // Act + Assert
        expect((await send('POST', BASE, VIEWER, { ...body, slug: `v-${suffix}` })).status).toBe(
            403
        );
        expect((await send('GET', BASE, [PermissionEnum.ACCESS_PANEL_ADMIN])).status).toBe(403);
        expect((await send('POST', BASE, MANAGER, body)).status).toBe(409);
        const httpHook = { ...body, slug: `bad-${suffix}`, webhookUrl: 'http://crm.example.com' };
        expect((await send('POST', BASE, MANAGER, httpHook)).status).toBe(400);
        expect((await send('POST', BASE, MANAGER, { ...body, slug: 'Not A Slug' })).status).toBe(
            400
        );
        const missing = `${BASE}/${randomUUID()}`;
        expect(
            (await send('POST', `${missing}/rotate-key`, MANAGER, { graceHours: 1 })).status
        ).toBe(404);
        expect(
            (await send('POST', `${missing}/rotate-secret`, MANAGER, { graceHours: 200 })).status
        ).toBe(400);
        // Only the one successful creation is a mutation record (403s audit as denials).
        expect(mutationAudits()).toHaveLength(1);
    });
});
