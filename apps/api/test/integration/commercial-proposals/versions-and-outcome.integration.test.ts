/**
 * HOS-3294 through the API: opening a new version and recording / undoing the
 * customer's answer. Each 409 reason, two simultaneous version requests leaving
 * one draft, and the audit never carrying the note (AC-4.1, AC-4.2, AC-4.5 to
 * AC-4.7).
 */
import { commercialProposals, commercialProposalVersions, eq, getDb } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createProposalApp,
    draftBody,
    PROPOSAL_PERMISSIONS,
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

const proposalAudits = () =>
    audit.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.resourceType === 'commercial_proposal');

describe('commercial proposal versions and outcome', () => {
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

    const create = async (overrides: Record<string, unknown> = {}) => {
        const response = await send('POST', '', draftBody(catalog.planVersionId, overrides));
        expect(response.status).toBe(201);
        return (await response.json()).data as { id: string; updatedAt: string };
    };

    const issue = async (id: string, updatedAt: string) => {
        const response = await send('POST', `/${id}/issue`, { expectedUpdatedAt: updatedAt });
        expect(response.status).toBe(200);
        return (await response.json()).data as { versionNumber: number };
    };

    const findProposal = async (id: string) => {
        const [row] = await getDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        if (!row) throw new Error('proposal missing');
        return row;
    };

    const findVersions = async (id: string) =>
        getDb()
            .select()
            .from(commercialProposalVersions)
            .where(eq(commercialProposalVersions.proposalId, id));

    const statusOf = async (id: string) => {
        const response = await send('GET', `/${id}`);
        return (await response.json()).data.status as string;
    };

    it('opens the next version as a draft copy and keeps the issued one intact', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);
        const before = await findVersions(id);
        expect(before).toHaveLength(1);
        expect(before[0]).toMatchObject({ versionNumber: 1, status: 'ISSUED' });
        audit.mockClear();

        const opened = await send('POST', `/${id}/versions`);
        expect(opened.status).toBe(201);
        expect((await opened.json()).data).toMatchObject({
            versionNumber: 2,
            updatedAt: expect.any(String)
        });

        const after = await findVersions(id);
        expect(after).toHaveLength(2);
        const draft = after.find((version) => version.versionNumber === 2);
        const issued = after.find((version) => version.versionNumber === 1);
        expect(draft).toMatchObject({ status: 'DRAFT' });
        expect(issued).toMatchObject({ status: 'ISSUED' });
        // A field-by-field copy: the recipient, total, cycle and conditions.
        expect(draft?.recipientName).toBe(issued?.recipientName);
        expect(draft?.amountMinor).toBe(issued?.amountMinor);
        expect(draft?.conditionsText).toBe(issued?.conditionsText);
        expect(proposalAudits()).toEqual([
            expect.objectContaining({
                action: 'update',
                metadata: { operation: 'new_version', versionNumber: 2 }
            })
        ]);
    });

    it('refuses a second version while a draft is open, and two simultaneous requests leave one draft', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);
        audit.mockClear();

        const [first, second] = await Promise.all([
            send('POST', `/${id}/versions`),
            send('POST', `/${id}/versions`)
        ]);

        const statuses = [first.status, second.status].sort();
        expect(statuses).toEqual([201, 409]);
        const refused = [first, second].find((response) => response.status === 409);
        expect(refused).toBeDefined();
        const refusedBody = (await (refused as Response).json()) as {
            error: { reason: string };
        };
        expect(refusedBody.error.reason).toBe('PROPOSAL_DRAFT_EXISTS');

        const versions = await findVersions(id);
        const drafts = versions.filter((version) => version.status === 'DRAFT');
        expect(drafts).toHaveLength(1);
        expect(drafts[0]?.versionNumber).toBe(2);
    });

    it('records the answer with the note outside the audit metadata', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);
        audit.mockClear();

        const answered = await send('POST', `/${id}/outcome`, {
            versionNumber: 1,
            outcome: 'ACCEPTED',
            note: 'Nota confidencial de Zulema'
        });
        expect(answered.status).toBe(200);
        expect((await answered.json()).data).toEqual({
            id,
            number: expect.any(Number),
            versionNumber: 1
        });

        const proposal = await findProposal(id);
        expect(proposal.outcome).toBe('ACCEPTED');
        expect(proposal.outcomeNote).toBe('Nota confidencial de Zulema');
        expect(proposal.outcomeBy).toBe(staffId);

        expect(proposalAudits()).toEqual([
            expect.objectContaining({
                action: 'update',
                metadata: { operation: 'accept', versionNumber: 1 }
            })
        ]);
        expect(JSON.stringify(proposalAudits())).not.toContain('Nota confidencial');
        expect(JSON.stringify(proposalAudits())).not.toContain('Zulema');
    });

    it('audits a rejection and undoes it back to the date-derived status', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);
        audit.mockClear();

        const rejected = await send('POST', `/${id}/outcome`, {
            versionNumber: 1,
            outcome: 'REJECTED'
        });
        expect(rejected.status).toBe(200);
        expect(proposalAudits()).toEqual([
            expect.objectContaining({ metadata: { operation: 'reject', versionNumber: 1 } })
        ]);

        audit.mockClear();
        const undone = await send('DELETE', `/${id}/outcome`);
        expect(undone.status).toBe(200);
        expect((await undone.json()).data).toEqual({ id, number: expect.any(Number) });
        expect((await findProposal(id)).outcome).toBeNull();
        expect(await statusOf(id)).toBe('ISSUED');
        expect(proposalAudits()).toEqual([
            expect.objectContaining({
                action: 'update',
                metadata: { operation: 'undo_outcome', versionNumber: 1 }
            })
        ]);
    });

    it('refuses each state conflict with 409', async () => {
        // An open draft refuses before anything else.
        const openDraft = await create();
        await issue(openDraft.id, openDraft.updatedAt);
        await send('POST', `/${openDraft.id}/versions`);
        const draftExists = await send('POST', `/${openDraft.id}/outcome`, {
            versionNumber: 2,
            outcome: 'ACCEPTED'
        });
        expect(draftExists.status).toBe(409);
        expect((await draftExists.json()).error.reason).toBe('PROPOSAL_DRAFT_EXISTS');

        // Accepting a version that is no longer the latest.
        const stale = await create();
        await issue(stale.id, stale.updatedAt);
        const opened = await send('POST', `/${stale.id}/versions`);
        const openedData = (await opened.json()).data as { updatedAt: string };
        await issue(stale.id, openedData.updatedAt);
        const notLatest = await send('POST', `/${stale.id}/outcome`, {
            versionNumber: 1,
            outcome: 'ACCEPTED'
        });
        expect(notLatest.status).toBe(409);
        expect((await notLatest.json()).error.reason).toBe('PROPOSAL_NOT_LATEST_VERSION');

        // An answer already set.
        const answered = await create();
        await issue(answered.id, answered.updatedAt);
        await send('POST', `/${answered.id}/outcome`, { versionNumber: 1, outcome: 'ACCEPTED' });
        const alreadySet = await send('POST', `/${answered.id}/outcome`, {
            versionNumber: 1,
            outcome: 'ACCEPTED'
        });
        expect(alreadySet.status).toBe(409);
        expect((await alreadySet.json()).error.reason).toBe('PROPOSAL_OUTCOME_ALREADY_SET');

        // Accepting an expired version refuses; rejecting it succeeds. An issued
        // version is immutable (trigger), so the draft is dated in the past
        // directly, which the immutability trigger does not watch.
        const expired = await create();
        await getDb()
            .update(commercialProposalVersions)
            .set({
                status: 'ISSUED',
                validUntil: '2026-03-15',
                issuedAt: new Date('2026-03-15T00:00:00.000Z'),
                issuedBy: staffId
            })
            .where(eq(commercialProposalVersions.proposalId, expired.id));
        const refuse = await send('POST', `/${expired.id}/outcome`, {
            versionNumber: 1,
            outcome: 'ACCEPTED'
        });
        expect(refuse.status).toBe(409);
        expect((await refuse.json()).error.reason).toBe('PROPOSAL_EXPIRED');
        const reject = await send('POST', `/${expired.id}/outcome`, {
            versionNumber: 1,
            outcome: 'REJECTED'
        });
        expect(reject.status).toBe(200);
        expect(await statusOf(expired.id)).toBe('REJECTED');
        // Undoing after the validity ended goes back to expired, not to issued.
        expect((await send('DELETE', `/${expired.id}/outcome`)).status).toBe(200);
        expect(await statusOf(expired.id)).toBe('EXPIRED');
    });

    it('answers 403 to a panel actor without the permission, before looking at the input', async () => {
        const { id } = await create();
        const denied = proposalHeaders({
            id: staffId,
            permissions: PROPOSAL_PERMISSIONS.filter(
                (permission) => permission !== PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE
            )
        });

        // The malformed id only answers 403 while the route itself asks the permission.
        for (const target of [id, 'not-a-uuid']) {
            const version = await send('POST', `/${target}/versions`, undefined, denied);
            const outcome = await send(
                'POST',
                `/${target}/outcome`,
                { versionNumber: 1, outcome: 'ACCEPTED' },
                denied
            );
            const undo = await send('DELETE', `/${target}/outcome`, undefined, denied);

            expect([version.status, outcome.status, undo.status]).toEqual([403, 403, 403]);
        }
    });
});
