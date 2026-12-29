/**
 * HOS-3287: create, save and discard a proposal draft, with fake ports and
 * in-memory models.
 */
import { COMMERCIAL_PROPOSAL_DEFAULTS, PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { catalog, catalogPlan, draft, line } from './proposal-draft.fixtures.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const CUSTOMER = '00000000-0000-4000-8000-0000000000a2';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const UNKNOWN = '00000000-0000-4000-8000-0000000000b2';
const DRAFT = '00000000-0000-4000-8000-0000000000c1';

const NOW = new Date('2026-03-17T02:30:00.000Z');
const SAVED_AT = new Date('2026-03-01T10:00:00.123Z');
const RESAVED_AT = new Date('2026-03-02T10:00:00.456Z');

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};
const outsider: Actor = { id: STAFF, roles: [RoleEnum.SUPER_ADMIN], permissions: [] };

const TX = { marker: 'outer transaction' } as never;

interface World {
    readonly proposal?: { erasedAt: Date | null } | null;
    readonly draft?: boolean;
    readonly issued?: boolean;
}

/** A service over in-memory models that record every write. */
function world({ proposal = { erasedAt: null }, draft: hasDraft = true, issued }: World = {}) {
    let storedDraft = hasDraft
        ? {
              id: DRAFT,
              versionNumber: issued ? 2 : 1,
              updatedAt: SAVED_AT,
              locale: 'es',
              content: { schemaVersion: 1, lines: [], items: [] },
              conditionsText: 'kept conditions'
          }
        : null;
    const row = proposal ? { id: PROPOSAL, number: 7, ...proposal } : null;

    const proposalModel = {
        isLinkableUser: vi.fn(async ({ id }: { id: string }) => id === CUSTOMER),
        insertProposal: vi.fn(async (_input: unknown) => ({ id: PROPOSAL, number: 7 })),
        findById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        lockById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        touchActivity: vi.fn(async (_input: unknown) => true),
        deleteProposal: vi.fn(async (_input: unknown) => true)
    };
    const versionModel = {
        findDraft: vi.fn(async () => storedDraft),
        findLatestIssued: vi.fn(async () => (issued ? { versionNumber: 1 } : null)),
        insertDraft: vi.fn(async (_input: unknown) => ({
            inserted: true,
            version: { versionNumber: 1, updatedAt: SAVED_AT }
        })),
        updateDraft: vi.fn(async (_input: unknown) => ({
            versionNumber: issued ? 2 : 1,
            updatedAt: RESAVED_AT
        })),
        deleteDraft: vi.fn(async (_input: unknown) => {
            storedDraft = null;
            return true;
        })
    };
    const catalogReader = {
        readCatalog: vi.fn(async () => catalog()),
        readPlanVersions: vi.fn(async () => []),
        readPlanVersion: vi.fn(async () => ({
            ...catalogPlan(),
            vertical: 'accommodation',
            current: true,
            sellable: true
        }))
    };
    const service = new CommercialProposalService(
        {},
        {
            catalogReader: catalogReader as never,
            labelResolver: {
                planName: ({ fallback }) => fallback,
                entitlementLabel: ({ key }) => key,
                limitLabel: ({ key }) => key,
                addonName: ({ fallback }) => fallback
            },
            settingsReader: { getProposalDefaults: async () => COMMERCIAL_PROPOSAL_DEFAULTS },
            clock: () => NOW,
            proposalModel: proposalModel as never,
            versionModel: versionModel as never
        }
    );
    /** Every write any model received. */
    const writes = () =>
        [
            proposalModel.insertProposal,
            proposalModel.touchActivity,
            proposalModel.deleteProposal,
            versionModel.insertDraft,
            versionModel.updateDraft,
            versionModel.deleteDraft
        ].reduce((total, mock) => total + mock.mock.calls.length, 0);
    return { service, proposalModel, versionModel, catalogReader, writes };
}

const createInput = () => ({ actor, ...draft() });

const saveInput = (expectedUpdatedAt = SAVED_AT.toISOString()) => ({
    ...createInput(),
    id: PROPOSAL,
    expectedUpdatedAt
});

/** The refusal a call rejects with: the operations run on an outer transaction. */
async function refused(call: Promise<unknown>): Promise<string | undefined> {
    return call.then(
        () => {
            throw new Error('expected a refusal');
        },
        (error: { reason?: string }) => error.reason
    );
}

describe('CommercialProposalService.create', () => {
    it('writes the proposal and version 1 on one transaction, at the clock instant', async () => {
        const { service, proposalModel, versionModel } = world();

        const result = await service.create(createInput(), { tx: TX });

        expect(result.data).toEqual({
            id: PROPOSAL,
            number: 7,
            versionNumber: 1,
            updatedAt: SAVED_AT
        });
        expect(proposalModel.insertProposal).toHaveBeenCalledExactlyOnceWith({
            values: { linkedUserId: null, lastActivityAt: NOW, createdBy: STAFF },
            tx: TX
        });
        expect(versionModel.insertDraft).toHaveBeenCalledExactlyOnceWith({
            values: expect.objectContaining({
                proposalId: PROPOSAL,
                versionNumber: 1,
                createdBy: STAFF,
                recipientName: 'Ana',
                recipientEmail: 'ana@example.com',
                validityDays: 15,
                conditionsText: COMMERCIAL_PROPOSAL_DEFAULTS.conditions.es
            }),
            tx: TX
        });
        expect(proposalModel.isLinkableUser).not.toHaveBeenCalled();
    });

    it('takes the validity the builder sends', async () => {
        const { service, versionModel } = world();

        await service.create({ ...createInput(), validityDays: 30 }, { tx: TX });

        expect(versionModel.insertDraft.mock.calls[0]?.[0]).toMatchObject({
            values: { validityDays: 30 }
        });
    });

    it('stores only the id of a linked account', async () => {
        const { service, proposalModel, versionModel } = world();

        await service.create({ ...createInput(), linkedUserId: CUSTOMER }, { tx: TX });

        expect(proposalModel.insertProposal.mock.calls[0]?.[0]).toMatchObject({
            values: { linkedUserId: CUSTOMER }
        });
        expect(versionModel.insertDraft.mock.calls[0]?.[0]).not.toHaveProperty(
            'values.linkedUserId'
        );
    });

    it('refuses an unknown or deleted account and writes nothing', async () => {
        const { service, writes } = world();

        const reason = await refused(
            service.create({ ...createInput(), linkedUserId: UNKNOWN }, { tx: TX })
        );

        expect(reason).toBe('PROPOSAL_USER_NOT_FOUND');
        expect(writes()).toBe(0);
    });

    it('refuses an account deleted before the insert and writes nothing', async () => {
        const { service, proposalModel, writes } = world();
        proposalModel.isLinkableUser.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

        const reason = await refused(
            service.create({ ...createInput(), linkedUserId: CUSTOMER }, { tx: TX })
        );

        expect(reason).toBe('PROPOSAL_USER_NOT_FOUND');
        expect(proposalModel.isLinkableUser).toHaveBeenLastCalledWith({
            id: CUSTOMER,
            tx: TX,
            forUpdate: true
        });
        expect(writes()).toBe(0);
    });

    it('answers the account before a catalog rule, and the shape before the account', async () => {
        const { service } = world();
        const badPlan = [line({ planVersionId: UNKNOWN })];

        expect(
            await refused(
                service.create(
                    { ...createInput(), lines: badPlan, linkedUserId: UNKNOWN },
                    { tx: TX }
                )
            )
        ).toBe('PROPOSAL_USER_NOT_FOUND');
        expect(
            await refused(
                service.create(
                    { ...createInput(), lines: [line(), line()], linkedUserId: UNKNOWN },
                    { tx: TX }
                )
            )
        ).toBe('PROPOSAL_DUPLICATE_VERTICAL');
    });

    it('refuses a plan the catalog does not offer and writes nothing', async () => {
        const { service, writes } = world();

        const reason = await refused(
            service.create(
                { ...createInput(), lines: [line({ planVersionId: UNKNOWN })] },
                { tx: TX }
            )
        );

        expect(reason).toBe('PROPOSAL_PLAN_NOT_AVAILABLE');
        expect(writes()).toBe(0);
    });

    it('refuses an actor without the permission before reading anything', async () => {
        const { service, proposalModel, catalogReader, writes } = world();

        const result = await service.create({
            ...createInput(),
            actor: outsider,
            linkedUserId: CUSTOMER
        });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(catalogReader.readCatalog).not.toHaveBeenCalled();
        expect(proposalModel.isLinkableUser).not.toHaveBeenCalled();
        expect(writes()).toBe(0);
    });
});

describe('CommercialProposalService.saveDraft', () => {
    it('replaces the draft, records the activity and returns the new date', async () => {
        const { service, proposalModel, versionModel } = world();

        const result = await service.saveDraft(saveInput(), { tx: TX });

        expect(result.data).toEqual({
            id: PROPOSAL,
            number: 7,
            versionNumber: 1,
            updatedAt: RESAVED_AT
        });
        expect(versionModel.updateDraft.mock.calls[0]?.[0]).toMatchObject({
            id: DRAFT,
            tx: TX,
            values: { conditionsText: 'kept conditions', amountMinor: 1000 }
        });
        expect(proposalModel.touchActivity).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            at: NOW,
            tx: TX
        });
    });

    it('refuses a date one millisecond old', async () => {
        const { service, writes } = world();

        const reason = await refused(
            service.saveDraft(saveInput('2026-03-01T10:00:00.122Z'), { tx: TX })
        );

        expect(reason).toBe('PROPOSAL_DRAFT_CHANGED');
        expect(writes()).toBe(0);
    });

    it('checks the date again under the lock', async () => {
        const { service, versionModel, writes } = world();
        const before = await versionModel.findDraft();
        versionModel.findDraft.mockReset();
        versionModel.findDraft
            .mockResolvedValueOnce(before)
            .mockResolvedValueOnce(before && { ...before, updatedAt: RESAVED_AT });

        const reason = await refused(service.saveDraft(saveInput(), { tx: TX }));

        expect(reason).toBe('PROPOSAL_DRAFT_CHANGED');
        expect(writes()).toBe(0);
    });

    it.each([
        ['an unknown id', { proposal: null }, 'PROPOSAL_NOT_FOUND'],
        ['an erased proposal', { proposal: { erasedAt: NOW } }, 'PROPOSAL_ERASED'],
        ['no draft', { draft: false }, 'PROPOSAL_NO_DRAFT']
    ] as const)('refuses %s before any catalog rule', async (_name, state, reason) => {
        const { service, writes } = world(state);

        const got = await refused(
            service.saveDraft(
                { ...saveInput(), lines: [line({ planVersionId: UNKNOWN })] },
                { tx: TX }
            )
        );

        expect(got).toBe(reason);
        expect(writes()).toBe(0);
    });
});

describe('CommercialProposalService.discardDraft', () => {
    const input = { actor, id: PROPOSAL };

    it('deletes a proposal that was never issued', async () => {
        const { service, proposalModel, versionModel } = world();

        const result = await service.discardDraft(input, { tx: TX });

        expect(result.data).toEqual({ proposalDeleted: true, versionNumber: 1 });
        expect(versionModel.deleteDraft).toHaveBeenCalledExactlyOnceWith({ id: DRAFT, tx: TX });
        expect(proposalModel.deleteProposal).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            tx: TX
        });
        expect(proposalModel.touchActivity).not.toHaveBeenCalled();
    });

    it('keeps an issued proposal and records the activity', async () => {
        const { service, proposalModel } = world({ issued: true });

        const result = await service.discardDraft(input, { tx: TX });

        expect(result.data).toEqual({ proposalDeleted: false, versionNumber: 2 });
        expect(proposalModel.deleteProposal).not.toHaveBeenCalled();
        expect(proposalModel.touchActivity).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            at: NOW,
            tx: TX
        });
    });

    it.each([
        ['an unknown id', { proposal: null }, 'PROPOSAL_NOT_FOUND'],
        ['an erased proposal', { proposal: { erasedAt: NOW } }, 'PROPOSAL_ERASED'],
        ['no draft', { draft: false }, 'PROPOSAL_NO_DRAFT']
    ] as const)('refuses %s', async (_name, state, reason) => {
        const { service, writes } = world(state);

        expect(await refused(service.discardDraft(input, { tx: TX }))).toBe(reason);
        expect(writes()).toBe(0);
    });

    it('refuses an actor without the permission before locking the row', async () => {
        const { service, proposalModel } = world();

        const result = await service.discardDraft({ actor: outsider, id: PROPOSAL });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(proposalModel.lockById).not.toHaveBeenCalled();
    });
});
