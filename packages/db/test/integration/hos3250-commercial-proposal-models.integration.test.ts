/**
 * HOS-3274: round trip of the commercial proposal models, the row lock and the
 * one-draft rule. Rows are committed (the lock and the race need two
 * transactions) and deleted in `afterEach`.
 */
import { createHash } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { CommercialProposalModel } from '../../src/models/commercial-proposal/commercial-proposal.model.ts';
import { CommercialProposalDocumentModel } from '../../src/models/commercial-proposal/commercial-proposal-document.model.ts';
import {
    CommercialProposalVersionModel,
    type NewCommercialProposalDraft
} from '../../src/models/commercial-proposal/commercial-proposal-version.model.ts';
import {
    commercialProposalDocuments,
    commercialProposals
} from '../../src/schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, getTestDb, testData } from './helpers.ts';

const proposals = new CommercialProposalModel();
const versions = new CommercialProposalVersionModel();
const documents = new CommercialProposalDocumentModel();

const AT = new Date('2026-03-01T12:00:00.000Z');
const LATER = new Date('2026-03-02T12:00:00.000Z');

const createdUserIds: string[] = [];
const createdProposalIds: string[] = [];
const documentVersionIds: string[] = [];

async function seed() {
    const user = testData.user();
    await getTestDb().insert(users).values(user);
    createdUserIds.push(user.id);
    const proposal = await proposals.insertProposal({
        values: { lastActivityAt: AT, createdBy: user.id }
    });
    createdProposalIds.push(proposal.id);
    return { userId: user.id, proposal };
}

function draftValues(
    proposalId: string,
    userId: string,
    versionNumber = 1
): NewCommercialProposalDraft {
    return {
        proposalId,
        versionNumber,
        createdBy: userId,
        locale: 'es',
        recipientName: 'Ana',
        recipientEmail: 'ana@example.com',
        content: { schemaVersion: 1, lines: [], items: ['one'] },
        amountMinor: 3_000_000_000,
        cycle: 'annual',
        paymentMethod: 'MANUAL',
        validityDays: 15,
        conditionsText: 'Conditions'
    };
}

async function insertDraft(proposalId: string, userId: string, versionNumber = 1) {
    const result = await versions.insertDraft({
        values: draftValues(proposalId, userId, versionNumber)
    });
    if (!result.inserted) throw new Error('draft not inserted');
    return result.version;
}

beforeAll(() => {
    setDb(getTestDb());
});

/** The immutability triggers of extras 076, off only inside the cleanup transaction. */
const IMMUTABILITY_TRIGGERS = [
    ['commercial_proposal_version', 'trg_commercial_proposal_version_immutable'],
    ['commercial_proposal_document', 'trg_commercial_proposal_document_immutable']
] as const;

async function setImmutability(db: DrizzleClient, state: 'ENABLE' | 'DISABLE') {
    for (const [table, trigger] of IMMUTABILITY_TRIGGERS) {
        await db.execute(sql.raw(`ALTER TABLE ${table} ${state} TRIGGER ${trigger}`));
    }
}

afterEach(async () => {
    await getTestDb().transaction(async (tx) => {
        const db = tx as unknown as DrizzleClient;
        await setImmutability(db, 'DISABLE');
        if (documentVersionIds.length > 0) {
            await db
                .delete(commercialProposalDocuments)
                .where(inArray(commercialProposalDocuments.versionId, documentVersionIds));
            documentVersionIds.length = 0;
        }
        if (createdProposalIds.length > 0) {
            await db
                .update(commercialProposals)
                .set({
                    outcome: null,
                    outcomeVersionId: null,
                    outcomeNote: null,
                    outcomeAt: null,
                    outcomeBy: null
                })
                .where(inArray(commercialProposals.id, createdProposalIds));
            await db
                .delete(commercialProposals)
                .where(inArray(commercialProposals.id, createdProposalIds));
            createdProposalIds.length = 0;
        }
        if (createdUserIds.length > 0) {
            await db.delete(users).where(inArray(users.id, createdUserIds));
            createdUserIds.length = 0;
        }
        await setImmutability(db, 'ENABLE');
    });
});

afterAll(async () => {
    await closeTestPool();
});

describe('CommercialProposalModel (HOS-3274)', () => {
    it('writes a proposal with version 1 in DRAFT (AC-1.1)', async () => {
        const { userId, proposal } = await seed();

        const version = await insertDraft(proposal.id, userId);

        expect(proposal.number).toBeGreaterThan(0);
        expect(version).toMatchObject({ versionNumber: 1, status: 'DRAFT', validUntil: null });
        expect(await proposals.findById({ id: proposal.id })).toMatchObject({
            id: proposal.id,
            lastActivityAt: AT
        });
        expect(await proposals.findById({ id: crypto.randomUUID() })).toBeNull();
    });

    it('records activity, the answer and the linked account, and clears the answer', async () => {
        const { userId, proposal } = await seed();
        const version = await insertDraft(proposal.id, userId);
        const id = proposal.id;

        expect(await proposals.touchActivity({ id, at: LATER })).toBe(true);
        expect(await proposals.setLinkedUser({ id, linkedUserId: userId })).toBe(true);
        expect(
            await proposals.setOutcome({
                id,
                values: {
                    outcome: 'ACCEPTED',
                    outcomeVersionId: version.id,
                    outcomeNote: 'ok',
                    outcomeAt: LATER,
                    outcomeBy: userId
                }
            })
        ).toBe(true);
        expect(await proposals.findById({ id })).toMatchObject({
            lastActivityAt: LATER,
            linkedUserId: userId,
            outcome: 'ACCEPTED',
            outcomeNote: 'ok'
        });

        expect(await proposals.clearOutcome({ id })).toBe(true);
        expect(await proposals.findById({ id })).toMatchObject({
            outcome: null,
            outcomeVersionId: null,
            outcomeAt: null
        });
        expect(await proposals.touchActivity({ id: crypto.randomUUID(), at: AT })).toBe(false);
    });

    it('deletes an unissued proposal together with its draft', async () => {
        const { userId, proposal } = await seed();
        await insertDraft(proposal.id, userId);

        expect(await proposals.deleteProposal({ id: proposal.id })).toBe(true);

        expect(await versions.listByProposal({ proposalId: proposal.id })).toEqual([]);
        expect(await proposals.deleteProposal({ id: proposal.id })).toBe(false);
    });

    it('lockById makes a second locker wait for the first transaction', async () => {
        const { proposal } = await seed();
        const db = getTestDb();
        const events: string[] = [];
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        let locked: () => void = () => {};
        const firstHasLock = new Promise<void>((resolve) => {
            locked = resolve;
        });

        const first = db.transaction(async (tx) => {
            await proposals.lockById({ id: proposal.id, tx: tx as never });
            locked();
            await held;
            events.push('first commits');
        });
        await firstHasLock;
        const second = db.transaction(async (tx) => {
            const row = await proposals.lockById({ id: proposal.id, tx: tx as never });
            events.push('second locked');
            return row;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        release();
        await first;
        const row = await second;

        expect(row?.id).toBe(proposal.id);
        expect(events).toEqual(['first commits', 'second locked']);
    });

    it('isLinkableUser with forUpdate locks the account against a concurrent delete (HOS-3298)', async () => {
        const customer = testData.user();
        await getTestDb().insert(users).values(customer);
        createdUserIds.push(customer.id);
        const db = getTestDb();
        const events: string[] = [];
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        let locked: () => void = () => {};
        const firstHasLock = new Promise<void>((resolve) => {
            locked = resolve;
        });

        const first = db.transaction(async (tx) => {
            const linkable = await proposals.isLinkableUser({
                id: customer.id,
                tx: tx as never,
                forUpdate: true
            });
            expect(linkable).toBe(true);
            locked();
            await held;
            events.push('link commits');
        });
        await firstHasLock;
        const second = db.transaction(async (tx) => {
            await (tx as unknown as DrizzleClient).delete(users).where(eq(users.id, customer.id));
            events.push('account deleted');
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        release();
        await first;
        await second;

        // The delete waited for the row lock, so it can never slip between the
        // check and the write that links the account.
        expect(events).toEqual(['link commits', 'account deleted']);
    });
});

describe('CommercialProposalVersionModel (HOS-3274)', () => {
    it('refuses a second draft without aborting the transaction (AC-4.2)', async () => {
        const { userId, proposal } = await seed();
        await insertDraft(proposal.id, userId);

        await getTestDb().transaction(async (tx) => {
            const result = await versions.insertDraft({
                values: draftValues(proposal.id, userId, 2),
                tx: tx as never
            });
            expect(result).toEqual({ inserted: false });
            // A 23505 would have aborted the transaction and this read would fail.
            expect(
                await versions.listByProposal({ proposalId: proposal.id, tx: tx as never })
            ).toHaveLength(1);
        });
    });

    it('creates one draft out of two simultaneous requests (AC-4.2)', async () => {
        const { userId, proposal } = await seed();
        const request = () => versions.insertDraft({ values: draftValues(proposal.id, userId, 1) });

        const results = await Promise.all([request(), request()]);

        expect(results.filter((result) => result.inserted)).toHaveLength(1);
        expect(await versions.listByProposal({ proposalId: proposal.id })).toHaveLength(1);
    });

    it('updates, issues and reads versions, and never writes an issued one', async () => {
        const { userId, proposal } = await seed();
        const proposalId = proposal.id;
        const first = await insertDraft(proposalId, userId);
        const values = { ...draftValues(proposalId, userId), recipientName: 'Bea' };
        const { proposalId: _p, versionNumber: _n, createdBy: _c, ...changes } = values;

        expect(await versions.updateDraft({ id: first.id, values: changes })).toMatchObject({
            recipientName: 'Bea',
            amountMinor: 3_000_000_000
        });
        expect(await versions.findDraft({ proposalId })).toMatchObject({ id: first.id });
        expect(await versions.findLatestIssued({ proposalId })).toBeNull();

        const issued = await versions.markIssued({
            id: first.id,
            validUntil: '2026-03-16',
            issuedAt: AT,
            issuedBy: userId
        });
        expect(issued).toMatchObject({ status: 'ISSUED', validUntil: '2026-03-16', issuedAt: AT });
        expect(await versions.updateDraft({ id: first.id, values: changes })).toBeNull();
        expect(await versions.deleteDraft({ id: first.id })).toBe(false);

        const second = await insertDraft(proposalId, userId, 2);
        const listed = await versions.listByProposal({ proposalId });
        expect(listed.map((version) => version.versionNumber)).toEqual([2, 1]);
        expect(await versions.findLatestIssued({ proposalId })).toMatchObject({ id: first.id });
        expect(await versions.findByNumber({ proposalId, versionNumber: 2 })).toMatchObject({
            id: second.id
        });
        expect(await versions.findByNumber({ proposalId, versionNumber: 3 })).toBeNull();
        expect(await versions.deleteDraft({ id: second.id })).toBe(true);
        expect(await versions.findDraft({ proposalId })).toBeNull();
    });

    it('fails loudly when the version number is taken and there is no draft', async () => {
        const { userId, proposal } = await seed();
        const first = await insertDraft(proposal.id, userId);
        await versions.markIssued({
            id: first.id,
            validUntil: '2026-03-16',
            issuedAt: AT,
            issuedBy: userId
        });

        await expect(insertDraft(proposal.id, userId, 1)).rejects.toThrow(
            'database operation failed'
        );
    });
});

describe('CommercialProposalDocumentModel (HOS-3274)', () => {
    it('round trips the bytes and reads the metadata without them', async () => {
        const { userId, proposal } = await seed();
        const version = await insertDraft(proposal.id, userId);
        const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
        const sha256 = createHash('sha256').update(pdf).digest('hex');
        documentVersionIds.push(version.id);

        await documents.insertDocument({
            values: { versionId: version.id, pdf, sha256, byteSize: pdf.length }
        });

        const stored = await documents.findByVersionId({ versionId: version.id });
        expect(stored?.pdf.equals(pdf)).toBe(true);
        expect(await documents.findMetaByVersionIds({ versionIds: [version.id] })).toEqual([
            { versionId: version.id, sha256, byteSize: pdf.length }
        ]);
        expect(await documents.findMetaByVersionIds({ versionIds: [] })).toEqual([]);
        expect(await documents.findByVersionId({ versionId: crypto.randomUUID() })).toBeNull();
    });
});
