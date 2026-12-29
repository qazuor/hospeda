/**
 * HOS-2780 PR 5: admin routes of the integrations outbox through the real app.
 *
 * - The client list carries per-client pending/failed/dead counts and the global
 *   backlog age; deliveries and quarantined events are paginated lists that reject
 *   unknown query params.
 * - Requeue and backfill need `INTEGRATION_CLIENT_MANAGE` and are audited; reads need
 *   `INTEGRATION_CLIENT_VIEW`.
 * - AC-21: no admin response (client list, deliveries, backfill) carries a key hash, an
 *   encrypted secret or a plaintext credential.
 *
 * The backfill is exercised as a dry run here: a real run writes historical events for
 * every row of this shared database. Its effects are tested in service-core
 * (integration-backfill.test.ts). A real run's HTTP side (202 with a `runId`, 409 while
 * one runs, the audit of its result when it ends) is checked with the background runner
 * stubbed, so nothing is written. A dry run above the source-row limit answers 422
 * with the script to run instead (the limit is lowered for that case).
 */
import { randomUUID } from 'node:crypto';
import { eq, getDb, integrationDeliveries, integrationEvents, sql } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { type IntegrationEventDraft, insertIntegrationEvents } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/audit-logger')>()),
    auditLog: vi.fn()
}));

import { initApp } from '../../../src/app';
import { integrationBackfillDryRunPolicy } from '../../../src/services/integration/integration-backfill-dry-run-policy';
import { integrationBackfillRunner } from '../../../src/services/integration/integration-backfill-runner';
import { AuditEventType, auditLog } from '../../../src/utils/audit-logger';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { headers as mockActorHeaders } from '../plan-publication/plan-publication.helpers.js';

const ADMIN = '/api/v1/admin/integrations';
const MANAGER = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.INTEGRATION_CLIENT_VIEW,
    PermissionEnum.INTEGRATION_CLIENT_MANAGE
];
const VIEWER = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.INTEGRATION_CLIENT_VIEW];
const SECRET_FIELDS = [
    'apiKeyHash',
    'previousApiKeyHash',
    'signingSecretEnc',
    'previousSigningSecretEnc',
    'ciphertext',
    'authTag'
];

const suffix = randomUUID().slice(0, 8);
let app: ReturnType<typeof initApp>;
let previousMasterKey: string | undefined;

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

function mutationAudits() {
    return vi
        .mocked(auditLog)
        .mock.calls.map(([entry]) => entry)
        .filter((entry) => entry.auditEvent === AuditEventType.ROUTE_MUTATION);
}

/** Creates a client through the API; returns its id and the revealed credentials. */
async function createClient(slug: string) {
    const response = await send('POST', `${ADMIN}/clients`, MANAGER, {
        slug,
        name: 'Outbox CRM',
        webhookUrl: 'https://crm.example.com/hook',
        eventTypes: ['user.created'],
        scopes: ['events:read']
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
        data: { client: { id: string }; apiKey: string; signingSecret: string };
    };
    return { id: body.data.client.id, apiKey: body.data.apiKey, secret: body.data.signingSecret };
}

/** A valid `user.created` draft, or a quarantined one with `email: ''`. */
function userDraft(email?: string): IntegrationEventDraft {
    const userId = randomUUID();
    const at = new Date('2026-01-01T00:00:00.000Z');
    return {
        type: 'user.created',
        occurredAt: at,
        subject: { userId, vertical: null },
        naturalKey: `user.created:outbox-routes:${userId}`,
        data: {
            userId,
            email: email ?? `outbox-routes-${userId}@example.com`,
            displayName: null,
            firstName: null,
            lastName: null,
            phones: { mobile: null, whatsapp: null, work: null, home: null },
            city: null,
            region: null,
            createdAt: at.toISOString()
        }
    } as IntegrationEventDraft;
}

/** Inserts one event and a delivery of it to `clientId` in `status`; returns both ids. */
async function seedDelivery(input: {
    readonly clientId: string;
    readonly status: 'pending' | 'failed' | 'dead';
}) {
    const draft = userDraft();
    await insertIntegrationEvents({ drafts: [draft] });
    const [event] = await getDb()
        .select({ id: integrationEvents.id, seq: integrationEvents.seq })
        .from(integrationEvents)
        .where(eq(integrationEvents.naturalKey, draft.naturalKey));
    const [delivery] = await getDb()
        .insert(integrationDeliveries)
        .values({
            clientId: input.clientId,
            eventId: String(event?.id),
            status: input.status,
            attempts: input.status === 'pending' ? 0 : 6,
            firstAttemptAt: input.status === 'pending' ? null : new Date('2026-01-01T00:00:00Z'),
            nextAttemptAt: new Date('2026-01-08T00:00:00Z'),
            lastHttpStatus: input.status === 'pending' ? null : 503,
            lastError: input.status === 'pending' ? null : 'http_503'
        })
        .returning({ id: integrationDeliveries.id });
    return { eventId: String(event?.id), deliveryId: String(delivery?.id) };
}

describe('admin integration outbox routes', () => {
    it('lists counts and deliveries, requeues and backfills (dry run) without leaking credentials, auditing the mutations', async () => {
        // Arrange
        const client = await createClient(`outbox-${suffix}`);
        const failed = await seedDelivery({ clientId: client.id, status: 'failed' });
        await seedDelivery({ clientId: client.id, status: 'dead' });
        await seedDelivery({ clientId: client.id, status: 'pending' });
        vi.mocked(auditLog).mockClear();

        // Act: client list.
        const list = await send('GET', `${ADMIN}/clients`, VIEWER);
        const listText = await list.text();

        // Assert
        expect(list.status).toBe(200);
        const listBody = JSON.parse(listText) as {
            data: {
                items: Array<{ id: string; deliveryCounts: Record<string, number> }>;
                oldestUntranslatedFactAgeSeconds: number | null;
            };
        };
        const mine = listBody.data.items.find((item) => item.id === client.id);
        expect(mine?.deliveryCounts).toEqual({ pending: 1, failed: 1, dead: 1 });
        expect(listBody.data).toHaveProperty('oldestUntranslatedFactAgeSeconds');

        // Act: deliveries list, filtered.
        const deliveries = await send(
            'GET',
            `${ADMIN}/deliveries?clientId=${client.id}&status=failed&page=1&pageSize=10`,
            VIEWER
        );
        const deliveriesText = await deliveries.text();

        // Assert
        expect(deliveries.status).toBe(200);
        const deliveriesBody = JSON.parse(deliveriesText) as {
            data: {
                items: Array<Record<string, unknown>>;
                pagination: { total: number };
            };
        };
        expect(deliveriesBody.data.pagination.total).toBe(1);
        expect(deliveriesBody.data.items[0]).toMatchObject({
            id: failed.deliveryId,
            client: { id: client.id, slug: `outbox-${suffix}` },
            event: { id: failed.eventId, type: 'user.created' },
            status: 'failed',
            attempts: 6,
            lastHttpStatus: 503,
            lastError: 'http_503'
        });

        // Act: requeue every dead delivery of the client, then a dry-run backfill.
        const requeue = await send('POST', `${ADMIN}/deliveries/requeue`, MANAGER, {
            clientId: client.id,
            status: 'dead'
        });
        const backfill = await send('POST', `${ADMIN}/clients/${client.id}/backfill`, MANAGER, {
            dryRun: true
        });
        const backfillText = await backfill.text();

        // Assert
        expect(requeue.status).toBe(200);
        expect(((await requeue.json()) as { data: { requeued: number } }).data.requeued).toBe(1);
        expect(backfill.status).toBe(200);
        const report = (JSON.parse(backfillText) as { data: Record<string, unknown> }).data;
        expect(report).toMatchObject({ clientId: client.id, dryRun: true });
        expect(report.deferred).toEqual(expect.any(Number));
        expect(Array.isArray(report.byType)).toBe(true);

        // Assert AC-21: no credential, stored or plaintext, in any admin response.
        for (const text of [listText, deliveriesText, backfillText]) {
            expect(text).not.toContain(client.apiKey);
            expect(text).not.toContain(client.secret);
            for (const field of SECRET_FIELDS) expect(text).not.toContain(`"${field}"`);
        }

        // Assert: the two mutations are audited with what they touched, not their bodies.
        const audits = mutationAudits();
        expect(audits).toHaveLength(2);
        expect(audits.map((entry) => ('path' in entry ? entry.path : null))).toEqual([
            `${ADMIN}/deliveries/requeue`,
            `${ADMIN}/clients/${client.id}/backfill`
        ]);
        expect(audits[0]).toMatchObject({
            target: { clientId: client.id, deliveryStatus: 'dead' },
            fieldNames: ['clientId', 'status']
        });
        expect(audits[1]).toMatchObject({
            statusCode: 200,
            target: { clientId: client.id },
            fieldNames: ['dryRun'],
            result: { outcome: 'completed', dryRun: true, inserted: report.inserted }
        });
    });

    it('starts a real run in the background (202), refuses a second (409) and audits the result when it ends', async () => {
        // Arrange: the runner is stubbed, so no run writes anything.
        const client = await createClient(`background-${suffix}`);
        const runId = randomUUID();
        const start = vi.spyOn(integrationBackfillRunner, 'start');
        start.mockImplementationOnce(() => ({
            started: true,
            runId,
            completion: Promise.resolve()
        }));
        start.mockImplementationOnce(() => ({ started: false, holderRunId: runId }));
        vi.mocked(auditLog).mockClear();

        try {
            // Act
            const first = await send('POST', `${ADMIN}/clients/${client.id}/backfill`, MANAGER, {});
            const second = await send('POST', `${ADMIN}/clients/${client.id}/backfill`, MANAGER, {
                dryRun: false
            });
            const onSettled = start.mock.calls[0]?.[0].onSettled;
            onSettled?.({
                runId,
                ok: true,
                report: {
                    clientId: client.id,
                    dryRun: false,
                    facts: 3,
                    inserted: 2,
                    skipped: 1,
                    quarantined: 0,
                    deferred: 1,
                    byType: [{ type: 'user.created', inserted: 2, skipped: 1 }],
                    failures: [{ table: 'subscription', rowId: randomUUID(), reason: 'X:Y' }]
                }
            });

            // Assert: 202 with the run id; 409 naming the run that holds the slot.
            expect(first.status).toBe(202);
            expect(((await first.json()) as { data: unknown }).data).toEqual({
                started: true,
                runId
            });
            expect(second.status).toBe(409);
            const conflict = (await second.json()) as {
                error: { code: string; details: { holderRunId: string } };
            };
            expect(conflict.error).toMatchObject({
                code: 'CONFLICT',
                details: { holderRunId: runId }
            });

            // Assert: the start is audited (202), then the result once the run ends.
            const audits = mutationAudits();
            expect(
                audits.map((entry) => ('statusCode' in entry ? entry.statusCode : null))
            ).toEqual([202, 200]);
            for (const audit of audits) {
                expect(audit).toMatchObject({
                    target: { clientId: client.id },
                    fieldNames: ['dryRun']
                });
                expect(audit).not.toHaveProperty('requestBody');
            }
            expect(audits[1]).toMatchObject({
                path: `${ADMIN}/clients/${client.id}/backfill`,
                result: {
                    outcome: 'completed',
                    runId,
                    inserted: 2,
                    skipped: 1,
                    deferred: 1,
                    byType: [{ type: 'user.created', inserted: 2, skipped: 1 }],
                    failuresByTable: { subscription: 1 }
                }
            });
        } finally {
            start.mockRestore();
        }
    });

    it('refuses a dry run above the source-row limit with 422 pointing to the script, running nothing', async () => {
        // Arrange: a limit of 0, below the rows this database holds (the client
        // creation alone writes none, so a user is committed first).
        const client = await createClient(`dry-cap-${suffix}`);
        await getDb().execute(
            sql`INSERT INTO users (id, slug, email, display_name, email_verified, lifecycle_state)
                VALUES (${randomUUID()}, ${`dry-cap-${suffix}`}, ${`dry-cap-${suffix}@example.com`},
                        'Dry cap', true, 'ACTIVE')`
        );
        const limit = vi.spyOn(integrationBackfillDryRunPolicy, 'maxSourceRows').mockReturnValue(0);
        const start = vi.spyOn(integrationBackfillRunner, 'start');
        vi.mocked(auditLog).mockClear();

        try {
            // Act
            const response = await send('POST', `${ADMIN}/clients/${client.id}/backfill`, MANAGER, {
                dryRun: true
            });

            // Assert
            expect(response.status).toBe(422);
            const body = (await response.json()) as {
                error: {
                    code: string;
                    reason: string;
                    details: { sourceRows: number; maxSourceRows: number; command: string };
                };
            };
            expect(body.error).toMatchObject({
                code: 'VALIDATION_ERROR',
                reason: 'INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE',
                details: {
                    maxSourceRows: 0,
                    command: `pnpm integrations:backfill --client=dry-cap-${suffix} --dry-run`
                }
            });
            expect(body.error.details.sourceRows).toBeGreaterThan(0);
            expect(start).not.toHaveBeenCalled();
            expect(mutationAudits()).toEqual([]);
        } finally {
            limit.mockRestore();
            start.mockRestore();
        }
    });

    it('lists quarantined events with their reason', async () => {
        // Arrange
        const draft = userDraft('');
        await insertIntegrationEvents({ drafts: [draft] });

        // Act
        const response = await send(
            'GET',
            `${ADMIN}/events/quarantined?page=1&pageSize=100`,
            VIEWER
        );

        // Assert
        expect(response.status).toBe(200);
        const body = (await response.json()) as {
            data: { items: Array<{ type: string; quarantineReason: string }> };
        };
        expect(body.data.items.length).toBeGreaterThan(0);
        expect(body.data.items[0]?.quarantineReason).toEqual(expect.any(String));
    });

    it('refuses missing permissions, unknown query params, bad bodies and a missing client', async () => {
        // Arrange
        const client = await createClient(`refuse-${suffix}`);
        const none = [PermissionEnum.ACCESS_PANEL_ADMIN];
        vi.mocked(auditLog).mockClear();

        // Act + Assert: permissions.
        expect((await send('GET', `${ADMIN}/deliveries`, none)).status).toBe(403);
        expect((await send('GET', `${ADMIN}/events/quarantined`, none)).status).toBe(403);
        expect(
            (await send('POST', `${ADMIN}/deliveries/requeue`, VIEWER, { ids: [randomUUID()] }))
                .status
        ).toBe(403);
        expect(
            (await send('POST', `${ADMIN}/clients/${client.id}/backfill`, VIEWER, {})).status
        ).toBe(403);

        // Act + Assert: input.
        expect((await send('GET', `${ADMIN}/deliveries?limit=5`, VIEWER)).status).toBe(400);
        expect((await send('GET', `${ADMIN}/deliveries?status=lost`, VIEWER)).status).toBe(400);
        expect(
            (await send('POST', `${ADMIN}/deliveries/requeue`, MANAGER, { ids: [] })).status
        ).toBe(400);
        expect(
            (
                await send('POST', `${ADMIN}/deliveries/requeue`, MANAGER, {
                    clientId: client.id,
                    status: 'delivered'
                })
            ).status
        ).toBe(400);
        expect(
            (await send('POST', `${ADMIN}/clients/${client.id}/backfill`, MANAGER, { dryRun: 'y' }))
                .status
        ).toBe(400);
        expect(
            (
                await send('POST', `${ADMIN}/clients/${randomUUID()}/backfill`, MANAGER, {
                    dryRun: true
                })
            ).status
        ).toBe(404);

        // No refused request is a mutation record.
        expect(mutationAudits()).toHaveLength(0);
    });
});
