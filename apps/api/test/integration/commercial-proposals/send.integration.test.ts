/**
 * HOS-3319 through the API: a proposal email with the production wiring of the
 * service. Only Brevo's HTTP endpoint is replaced, so the mailer, the
 * idempotency lookup, the stored PDF, the history and the webhook are the real
 * ones (AC-3.3, AC-3.4, AC-3.5, AC-3.7).
 */
import { randomUUID } from 'node:crypto';
import {
    commercialProposalDocuments,
    commercialProposalVersions,
    directEmailMessages,
    directEmailSuppressions,
    eq,
    getDb
} from '@repo/db';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCommercialProposalService } from '../../../src/routes/commercial-proposals/_singletons';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createProposalApp,
    draftBody,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

const mocks = vi.hoisted(() => ({
    audit: vi.fn(),
    sender: { email: 'laura@hospeda.com.ar' as string | undefined }
}));
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    auditLog: mocks.audit
}));
// The mock actor headers carry no name or email; a session does.
vi.mock('../../../src/utils/actor', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../../src/utils/actor')>();
    return {
        ...original,
        getActorFromContext: (ctx: Parameters<typeof original.getActorFromContext>[0]) => ({
            ...original.getActorFromContext(ctx),
            name: 'Laura Vega',
            email: mocks.sender.email
        })
    };
});

/** Path token of the Brevo webhook, generated per run. */
const brevoToken = randomUUID();
const SUBJECT = 'Asunto reservado';
const MESSAGE = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Mensaje reservado' }] }]
};

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' }
    });
const accepted = () => json(201, { messageId: `<${randomUUID()}@brevo>` });
/** What Brevo received, and what it answers. */
const provider = { bodies: [] as Record<string, unknown>[], answer: accepted };

const proposalAudits = () =>
    mocks.audit.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.resourceType === 'commercial_proposal');

describe('commercial proposal send', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        vi.stubEnv('HOSPEDA_EMAIL_API_KEY', randomUUID());
        vi.stubEnv('HOSPEDA_BREVO_WEBHOOK_SECRET', brevoToken);
        vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', '');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
        vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
            const target = String(url instanceof Request ? url.url : url);
            if (!target.endsWith('/smtp/email')) throw new Error(`Unexpected request: ${target}`);
            provider.bodies.push(JSON.parse(String(init?.body)));
            return provider.answer();
        });
    });
    beforeEach(() => {
        provider.bodies = [];
        provider.answer = accepted;
        mocks.sender.email = 'laura@hospeda.com.ar';
        mocks.audit.mockClear();
    });
    afterEach(() => vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', ''));
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const request = (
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

    const createDraft = async () => {
        const response = await request('POST', '', draftBody(catalog.planVersionId));
        expect(response.status).toBe(201);
        return (await response.json()).data as { id: string; updatedAt: string };
    };
    const issue = async (id: string, updatedAt: string) => {
        const response = await request('POST', `/${id}/issue`, { expectedUpdatedAt: updatedAt });
        expect(response.status).toBe(200);
    };
    const createIssued = async () => {
        const { id, updatedAt } = await createDraft();
        await issue(id, updatedAt);
        mocks.audit.mockClear();
        return id;
    };
    const email = (overrides: Record<string, unknown> = {}) => ({
        to: `ana-${randomUUID()}@example.test`,
        subject: SUBJECT,
        bodyJson: MESSAGE,
        idempotencyKey: randomUUID(),
        ...overrides
    });
    const sendEmail = (
        id: string,
        body: unknown = email(),
        { number = 1, headers = proposalHeaders({ id: staffId }) } = {}
    ) => request('POST', `/${id}/versions/${number}/send`, body, headers);
    const history = async (id: string) =>
        (await (await request('GET', `/${id}`)).json()).data.versions[0].sends as {
            to: string;
            status: string;
            error: string | null;
        }[];

    it('emails the stored PDF from the session admin and keeps it in the history', async () => {
        const id = await createIssued();
        const body = email();

        const response = await sendEmail(id, body);

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({ status: 'sent', error: null });
        expect(provider.bodies).toHaveLength(1);
        const [sent] = provider.bodies;
        expect(sent).toMatchObject({
            to: [{ email: body.to }],
            sender: { name: expect.stringMatching(/^Laura de Hospeda/) },
            replyTo: { email: 'laura@hospeda.com.ar' },
            attachment: [{ name: expect.stringMatching(/^hospeda-propuesta-\d+-v1\.pdf$/) }]
        });
        expect(sent?.htmlContent).toContain('Mensaje reservado');
        const [stored] = await getDb()
            .select({ pdf: commercialProposalDocuments.pdf })
            .from(commercialProposalDocuments)
            .innerJoin(
                commercialProposalVersions,
                eq(commercialProposalVersions.id, commercialProposalDocuments.versionId)
            )
            .where(eq(commercialProposalVersions.proposalId, id));
        const [attachment] = sent?.attachment as { content: string }[];
        expect(stored?.pdf.length).toBeGreaterThan(0);
        expect(attachment?.content).toBe(Buffer.from(stored?.pdf ?? []).toString('base64'));
        expect(await history(id)).toMatchObject([{ to: body.to, status: 'sent', error: null }]);
    });

    it.each([
        { status: 'failed', error: 'Sender is not valid', http: 400, requests: 1 },
        { status: 'unknown', error: null, http: 503, requests: 1 },
        { status: 'skipped', error: null, http: 201, requests: 0 }
    ])('answers 200 and audits a $status send', async ({ status, error, http, requests }) => {
        const id = await createIssued();
        const body = email();
        provider.answer = () => json(http, { message: 'Sender is not valid' });
        if (status === 'skipped') {
            vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', '@elsewhere.test');
        }

        const response = await sendEmail(id, body);

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({ status, error });
        expect(provider.bodies).toHaveLength(requests);
        expect(await history(id)).toMatchObject([{ to: body.to, status }]);
        expect(proposalAudits()).toEqual([
            expect.objectContaining({
                actorId: staffId,
                action: 'update',
                resourceId: id,
                metadata: { operation: 'send', versionNumber: 1 }
            })
        ]);
        const audited = JSON.stringify(mocks.audit.mock.calls);
        for (const value of [body.to, SUBJECT, 'Mensaje reservado', 'Sender is not valid']) {
            expect(audited).not.toContain(value);
        }
    });

    it('answers 200 suppressed without calling the provider', async () => {
        const id = await createIssued();
        const body = email();
        await getDb()
            .insert(directEmailSuppressions)
            .values({ email: body.to, reason: 'opt_out', createdBy: null });

        const response = await sendEmail(id, body);

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({ status: 'suppressed', error: null });
        expect(provider.bodies).toEqual([]);
        expect(await history(id)).toMatchObject([{ to: body.to, status: 'suppressed' }]);
        expect(proposalAudits()).toHaveLength(1);
    });

    it('sends one email for two simultaneous requests and for a later repeat (AC-3.5)', async () => {
        const id = await createIssued();
        const body = email();

        const both = await Promise.all([sendEmail(id, body), sendEmail(id, body)]);
        const repeated = await sendEmail(id, body);
        const changed = await sendEmail(id, { ...body, subject: 'Otro asunto' });

        expect(both.map(({ status }) => status)).toEqual([200, 200]);
        expect((await repeated.json()).data).toEqual({ status: 'sent', error: null });
        expect(changed.status).toBe(409);
        expect((await changed.json()).error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'PROPOSAL_SEND_KEY_CONFLICT'
        });
        expect(provider.bodies).toHaveLength(1);
        expect(await history(id)).toHaveLength(1);
    });

    it('never retries a doubtful send with the same key', async () => {
        const id = await createIssued();
        const body = email();
        provider.answer = () => json(503, { message: 'down' });

        await sendEmail(id, body);
        provider.answer = accepted;
        const repeated = await sendEmail(id, body);

        expect((await repeated.json()).data).toEqual({ status: 'unknown', error: null });
        expect(provider.bodies).toHaveLength(1);
    });

    it('replays the stored result once the version can no longer be sent', async () => {
        const id = await createIssued();
        const body = email();
        await sendEmail(id, body);
        const opened = await request('POST', `/${id}/versions`);
        await issue(id, (await opened.json()).data.updatedAt);

        const repeated = await sendEmail(id, body);

        expect(repeated.status).toBe(200);
        expect((await repeated.json()).data).toEqual({ status: 'sent', error: null });
        // A new send of that same version is refused: only the repeat goes through.
        expect((await sendEmail(id, email())).status).toBe(409);
        expect(provider.bodies).toHaveLength(1);
    });

    it('moves the send with the Brevo webhook: delivered, opened, bounced (AC-3.7)', async () => {
        const id = await createIssued();
        const body = email();
        const messageId = `<${randomUUID()}@brevo>`;
        provider.answer = () => json(201, { messageId });
        await sendEmail(id, body);

        for (const [name, status] of [
            ['delivered', 'delivered'],
            ['opened', 'opened'],
            ['hard_bounce', 'bounced']
        ] as const) {
            const response = await app.request(`/api/v1/public/webhooks/brevo/${brevoToken}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
                body: JSON.stringify({
                    event: name,
                    email: body.to,
                    'message-id': messageId,
                    ts_event: 1_795_600_810
                })
            });
            expect(response.status).toBe(200);
            expect(await history(id)).toMatchObject([{ status }]);
        }
        const suppressed = await getDb()
            .select()
            .from(directEmailSuppressions)
            .where(eq(directEmailSuppressions.email, body.to));
        expect(suppressed).toMatchObject([{ reason: 'hard_bounce' }]);
    });

    describe('refusals', () => {
        const refusal = async (response: Response) => {
            const { error } = (await response.json()) as {
                error: { code: string; reason?: string };
            };
            return [response.status, error.code, error.reason];
        };

        it('refuses each state with 409, sends nothing and audits nothing', async () => {
            const draft = await createDraft();
            const renewed = await createIssued();
            const opened = await request('POST', `/${renewed}/versions`);
            await issue(renewed, (await opened.json()).data.updatedAt);
            const expired = await createDraft();
            await getDb()
                .update(commercialProposalVersions)
                .set({
                    status: 'ISSUED',
                    validUntil: '2026-03-15',
                    issuedAt: new Date('2026-03-01T12:00:00.000Z'),
                    issuedBy: staffId
                })
                .where(eq(commercialProposalVersions.proposalId, expired.id));
            mocks.audit.mockClear();

            const answers = [
                await sendEmail(draft.id),
                await sendEmail(renewed),
                await sendEmail(expired.id)
            ];

            expect(await Promise.all(answers.map(refusal))).toEqual([
                [409, 'ALREADY_EXISTS', 'PROPOSAL_NOT_ISSUED'],
                [409, 'ALREADY_EXISTS', 'PROPOSAL_NOT_LATEST_VERSION'],
                [409, 'ALREADY_EXISTS', 'PROPOSAL_EXPIRED']
            ]);
            expect(provider.bodies).toEqual([]);
            expect(proposalAudits()).toEqual([]);
        });

        it('follows the contract order: 401, 403, 400, 404', async () => {
            const id = await createIssued();
            const denied = proposalHeaders({
                id: staffId,
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
            });
            const malformed = { type: 'doc', content: [{ text: 'sin tipo' }] };

            expect((await sendEmail(id, {}, { headers: proposalHeaders() })).status).toBe(401);
            expect((await sendEmail(id, {}, { headers: denied })).status).toBe(403);
            expect((await sendEmail('not-a-uuid', {}, { headers: denied })).status).toBe(403);
            for (const response of [
                await sendEmail(randomUUID(), {}),
                await sendEmail(id, email({ attachments: [] })),
                await sendEmail(id, email({ bodyJson: malformed })),
                await sendEmail(id, email(), { number: 2_147_483_648 })
            ]) {
                expect(response.status).toBe(400);
                expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
            }
            for (const response of [
                await sendEmail(randomUUID()),
                await sendEmail(id, email(), { number: 9 })
            ]) {
                expect(await refusal(response)).toEqual([404, 'NOT_FOUND', 'PROPOSAL_NOT_FOUND']);
            }
            expect(provider.bodies).toEqual([]);
        });

        it('keeps the direct email reasons for a missing sender email or mailer', async () => {
            const id = await createIssued();
            mocks.sender.email = undefined;
            expect(await refusal(await sendEmail(id))).toEqual([
                400,
                'VALIDATION_ERROR',
                'DIRECT_EMAIL_SENDER_EMAIL_MISSING'
            ]);

            const send = vi.spyOn(getCommercialProposalService(), 'send').mockResolvedValue({
                error: new ServiceError(
                    ServiceErrorCode.SERVICE_UNAVAILABLE,
                    'Direct email delivery is not configured (mailer missing).',
                    undefined,
                    'DIRECT_EMAIL_NOT_CONFIGURED'
                )
            });
            const unavailable = await sendEmail(id);
            send.mockRestore();
            expect(await refusal(unavailable)).toEqual([
                503,
                'SERVICE_UNAVAILABLE',
                'DIRECT_EMAIL_NOT_CONFIGURED'
            ]);
            const messages = await getDb()
                .select({ id: directEmailMessages.id })
                .from(directEmailMessages)
                .innerJoin(
                    commercialProposalVersions,
                    eq(
                        commercialProposalVersions.id,
                        directEmailMessages.commercialProposalVersionId
                    )
                )
                .where(eq(commercialProposalVersions.proposalId, id));
            expect(messages).toEqual([]);
        });

        // Last: the retention pass erases every proposal of this file.
        it('refuses an erased proposal with 409', async () => {
            const id = await createIssued();
            const { erased } = await getCommercialProposalService().eraseOverdue({
                now: new Date('2029-01-01T12:00:00.000Z')
            });
            expect(erased).toBeGreaterThan(0);

            expect(await refusal(await sendEmail(id))).toEqual([
                409,
                'ALREADY_EXISTS',
                'PROPOSAL_ERASED'
            ]);
            expect(provider.bodies).toEqual([]);
        });
    });
});
