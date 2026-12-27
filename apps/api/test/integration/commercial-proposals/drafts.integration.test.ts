/**
 * HOS-3292: create, save and discard drafts through the API. Every refusal has
 * its status, reason and `path` (AC-1.5, AC-1.6, AC-1.7, AC-1.9), a 403 answers
 * the same for any id and the audit holds no personal data.
 */
import { randomUUID } from 'node:crypto';
import { commercialProposals, commercialProposalVersions, eq, getDb } from '@repo/db';
import { CommercialProposalDraftSavedSchema, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditEventType } from '../../../src/utils/audit-logger';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createProposalApp,
    draftBody,
    NOW,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

const audit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    auditLog: audit
}));

/** The audit entries of proposals: the app audits other things too. */
const proposalAudits = () =>
    audit.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.resourceType === 'commercial_proposal');

describe('commercial proposal draft routes', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
    });
    afterEach(() => audit.mockClear());
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const send = (
        method: string,
        path: string,
        body?: unknown,
        headers = proposalHeaders({ id: staffId })
    ) =>
        app.request(`${proposalsPath}${path}`, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });

    const body = (overrides: Record<string, unknown> = {}) =>
        draftBody(catalog.planVersionId, overrides);

    const line = (overrides: Record<string, unknown> = {}) => ({
        vertical: 'accommodation',
        planVersionId: catalog.planVersionId,
        entitlements: [{ key: 'publish_accommodations', quota: null }],
        limits: [],
        complements: [],
        ...overrides
    });

    async function create() {
        const response = await send('POST', '', body());
        expect(response.status).toBe(201);
        const saved = CommercialProposalDraftSavedSchema.parse((await response.json()).data);
        return { ...saved, updatedAt: saved.updatedAt.toISOString() };
    }

    const findDraft = async (id: string) =>
        getDb()
            .select()
            .from(commercialProposalVersions)
            .where(eq(commercialProposalVersions.proposalId, id));

    const countProposals = async () =>
        (await getDb().select({ id: commercialProposals.id }).from(commercialProposals)).length;

    const refusal = async (response: Response) => {
        const { error } = await response.json();
        return {
            status: response.status,
            code: error.code,
            reason: error.reason,
            path: error.details?.path
        };
    };

    it('creates, saves and discards, auditing each without personal data', async () => {
        const created = await create();
        expect(created.versionNumber).toBe(1);
        expect((await findDraft(created.id))[0]).toMatchObject({
            status: 'DRAFT',
            recipientName: 'Zulema Quiroga',
            amountMinor: 2_500_000,
            validityDays: 30
        });

        const saved = await send('PUT', `/${created.id}/draft`, {
            ...body({ amountMinor: 3_100_000 }),
            expectedUpdatedAt: created.updatedAt
        });
        expect(saved.status).toBe(200);
        const next = CommercialProposalDraftSavedSchema.parse((await saved.json()).data);
        expect(next.updatedAt.toISOString()).not.toBe(created.updatedAt);
        expect((await findDraft(created.id))[0]?.amountMinor).toBe(3_100_000);

        const discarded = await send('DELETE', `/${created.id}/draft`);
        expect(discarded.status).toBe(200);
        expect((await discarded.json()).data).toEqual({ proposalDeleted: true });
        expect(await findDraft(created.id)).toEqual([]);

        const entry = (action: string, operation: string) => ({
            auditEvent: AuditEventType.BILLING_MUTATION,
            actorId: staffId,
            action,
            resourceType: 'commercial_proposal',
            resourceId: created.id,
            metadata: { operation, versionNumber: 1 }
        });
        expect(proposalAudits()).toEqual([
            entry('create', 'create'),
            entry('update', 'save_draft'),
            entry('delete', 'discard_draft')
        ]);
        expect(JSON.stringify(proposalAudits())).not.toMatch(/Zulema|zulema@|2500000|3100000/);
    });

    it.each([
        [
            'two lines of one vertical',
            () => ({ lines: [line(), line()] }),
            400,
            'PROPOSAL_DUPLICATE_VERTICAL',
            'lines.1'
        ],
        [
            'text the PDF cannot print',
            () => ({ recipientName: 'Zulema \u{1F600}' }),
            400,
            'PROPOSAL_TEXT_NOT_PRINTABLE',
            'recipientName'
        ],
        [
            'a plan version that is not offered',
            () => ({ lines: [line({ planVersionId: randomUUID() })] }),
            422,
            'PROPOSAL_PLAN_NOT_AVAILABLE',
            'lines.0.planVersionId'
        ],
        [
            'a key the vertical does not offer',
            () => ({ lines: [line({ entitlements: [{ key: 'nope', quota: null }] })] }),
            422,
            'PROPOSAL_KEY_NOT_ALLOWED',
            'lines.0.entitlements.0'
        ],
        [
            'an add-on that is not offered',
            () => ({
                lines: [line({ complements: [{ addonVersionId: randomUUID(), quantity: 1 }] })]
            }),
            422,
            'PROPOSAL_COMPLEMENT_NOT_ALLOWED',
            'lines.0.complements.0'
        ]
    ])('refuses %s on create and on save', async (_name, change, status, reason, path) => {
        const created = await create();
        const before = await findDraft(created.id);
        const total = await countProposals();
        audit.mockClear();
        const expected = { status, code: 'VALIDATION_ERROR', reason, path };

        expect(await refusal(await send('POST', '', body(change())))).toEqual(expected);
        expect(
            await refusal(
                await send('PUT', `/${created.id}/draft`, {
                    ...body(change()),
                    expectedUpdatedAt: created.updatedAt
                })
            )
        ).toEqual(expected);
        expect(await countProposals()).toBe(total);
        expect(await findDraft(created.id)).toEqual(before);
        expect(proposalAudits()).toEqual([]);
    });

    it('refuses an outdated save with 409 and keeps the first one', async () => {
        const created = await create();
        const save = (amountMinor: number) =>
            send('PUT', `/${created.id}/draft`, {
                ...body({ amountMinor }),
                expectedUpdatedAt: created.updatedAt
            });

        expect((await save(1111)).status).toBe(200);
        expect(await refusal(await save(2222))).toMatchObject({
            status: 409,
            code: 'ALREADY_EXISTS',
            reason: 'PROPOSAL_DRAFT_CHANGED'
        });
        expect((await findDraft(created.id))[0]?.amountMinor).toBe(1111);
    });

    it('answers 404 for an unknown proposal or account, and 409 without a draft', async () => {
        const unknown = randomUUID();
        const update = { ...body(), expectedUpdatedAt: NOW.toISOString() };
        const notFound = { status: 404, code: 'NOT_FOUND', reason: 'PROPOSAL_NOT_FOUND' };

        expect(await refusal(await send('PUT', `/${unknown}/draft`, update))).toMatchObject(
            notFound
        );
        expect(await refusal(await send('DELETE', `/${unknown}/draft`))).toMatchObject(notFound);
        expect(
            await refusal(await send('POST', '', body({ linkedUserId: unknown })))
        ).toMatchObject({ status: 404, reason: 'PROPOSAL_USER_NOT_FOUND' });

        const created = await create();
        await getDb()
            .update(commercialProposalVersions)
            .set({ status: 'ISSUED', validUntil: '2026-04-15', issuedAt: NOW, issuedBy: staffId })
            .where(eq(commercialProposalVersions.proposalId, created.id));
        const noDraft = { status: 409, code: 'ALREADY_EXISTS', reason: 'PROPOSAL_NO_DRAFT' };
        expect(await refusal(await send('PUT', `/${created.id}/draft`, update))).toMatchObject(
            noDraft
        );
        expect(await refusal(await send('DELETE', `/${created.id}/draft`))).toMatchObject(noDraft);
    });

    it('answers 401 to a guest and the same 403 for a real id, an unknown one and a bad body', async () => {
        const created = await create();
        audit.mockClear();
        const total = await countProposals();
        const guest = await send('DELETE', `/${created.id}/draft`, undefined, proposalHeaders());
        expect(guest.status).toBe(401);
        const denied = proposalHeaders({
            id: staffId,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.BILLING_SETTINGS_VIEW]
        });
        const forbidden = async (method: string, path: string, payload?: unknown) => {
            const response = await send(method, path, payload, denied);
            const { error } = await response.json();
            return { status: response.status, code: error.code, message: error.message };
        };

        for (const [method, suffix] of [
            ['PUT', '/draft'],
            ['DELETE', '/draft']
        ] as const) {
            const payload = method === 'PUT' ? { nonsense: true } : undefined;
            const real = await forbidden(method, `/${created.id}${suffix}`, payload);
            expect(real.status).toBe(403);
            expect(await forbidden(method, `/${randomUUID()}${suffix}`, payload)).toEqual(real);
            // Only the route's own gate refuses before reading the id.
            expect(await forbidden(method, `/not-an-id${suffix}`, payload)).toEqual(real);
        }
        expect((await forbidden('POST', '', { nonsense: true })).status).toBe(403);
        expect(await countProposals()).toBe(total);
        expect(await findDraft(created.id)).toHaveLength(1);
        expect(proposalAudits()).toEqual([]);
    });

    it('answers 400 to an unknown property or a bad id', async () => {
        expect((await send('POST', '', body({ planName: 'x' }))).status).toBe(400);
        expect((await send('DELETE', '/not-an-id/draft')).status).toBe(400);
    });
});
