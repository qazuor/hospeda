/**
 * HOS-3298: linking and unlinking an account, with fake ports and in-memory
 * models. Linking stores only the id and never counts as activity; an unknown
 * account and an erased or converted proposal refuse before any write.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { catalog, catalogPlan } from './proposal-draft.fixtures.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const CUSTOMER = '00000000-0000-4000-8000-0000000000a2';
const UNKNOWN = '00000000-0000-4000-8000-0000000000a3';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';

const NOW = new Date('2026-03-17T02:30:00.000Z');

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

const forbidden: Actor = { id: STAFF, roles: [RoleEnum.ADMIN], permissions: [] };

const TX = { marker: 'outer transaction' } as never;

interface World {
    readonly found?: boolean;
    readonly erased?: boolean;
    readonly converted?: boolean;
}

function world({ found = true, erased = false, converted = false }: World = {}) {
    const agreementId = converted ? '00000000-0000-4000-8000-0000000000e1' : null;
    const row = found
        ? { id: PROPOSAL, number: 7, erasedAt: erased ? NOW : null, agreementId }
        : null;
    const proposalModel = {
        findById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        lockById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        isLinkableUser: vi.fn(async ({ id }: { id: string }) => id === CUSTOMER),
        setLinkedUser: vi.fn(async (_input: unknown) => true),
        touchActivity: vi.fn(async (_input: unknown) => true)
    };
    const service = new CommercialProposalService(
        {},
        {
            catalogReader: {
                readCatalog: vi.fn(async () => catalog()),
                readPlanVersions: vi.fn(async () => []),
                readPlanVersion: vi.fn(async () => ({
                    ...catalogPlan(),
                    vertical: 'accommodation',
                    current: true,
                    sellable: true,
                    public: true
                }))
            } as never,
            labelResolver: {
                planName: ({ fallback }) => fallback,
                entitlementLabel: ({ key }) => key,
                limitLabel: ({ key }) => key,
                addonName: ({ fallback }) => fallback
            },
            settingsReader: {
                getProposalDefaults: async () => ({
                    validityDays: 15,
                    conditions: { es: 'x', en: '', pt: '' }
                })
            },
            clock: () => NOW,
            proposalModel: proposalModel as never
        }
    );
    return { service, proposalModel };
}

async function refused(call: Promise<unknown>): Promise<string | undefined> {
    return call.then(
        () => {
            throw new Error('expected a refusal');
        },
        (error: { reason?: string }) => error.reason
    );
}

describe('CommercialProposalService.setLinkedUser', () => {
    it('links an account, storing only its id and no activity', async () => {
        const { service, proposalModel } = world();

        const result = await service.setLinkedUser(
            { actor, id: PROPOSAL, userId: CUSTOMER },
            { tx: TX }
        );

        expect(result.data).toEqual({ id: PROPOSAL, number: 7 });
        expect(proposalModel.isLinkableUser).toHaveBeenCalledExactlyOnceWith({
            id: CUSTOMER,
            tx: TX,
            forUpdate: true
        });
        expect(proposalModel.setLinkedUser).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            linkedUserId: CUSTOMER,
            tx: TX
        });
        expect(proposalModel.touchActivity).not.toHaveBeenCalled();
    });

    it('unlinks with null', async () => {
        const { service, proposalModel } = world();

        await service.setLinkedUser({ actor, id: PROPOSAL, userId: null }, { tx: TX });

        expect(proposalModel.isLinkableUser).not.toHaveBeenCalled();
        expect(proposalModel.setLinkedUser).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            linkedUserId: null,
            tx: TX
        });
    });

    it('refuses an unknown account and writes nothing', async () => {
        const { service, proposalModel } = world();

        expect(
            await refused(
                service.setLinkedUser({ actor, id: PROPOSAL, userId: UNKNOWN }, { tx: TX })
            )
        ).toBe('PROPOSAL_USER_NOT_FOUND');
        expect(proposalModel.setLinkedUser).not.toHaveBeenCalled();
    });

    it.each([
        ['an unknown proposal', { found: false }, 'PROPOSAL_NOT_FOUND'],
        ['an erased proposal', { erased: true }, 'PROPOSAL_ERASED'],
        ['a converted proposal', { converted: true }, 'PROPOSAL_ALREADY_CONVERTED']
    ] as const)('refuses %s, to link and to unlink', async (_name, state, reason) => {
        const { service, proposalModel } = world(state);

        for (const userId of [CUSTOMER, null]) {
            expect(
                await refused(service.setLinkedUser({ actor, id: PROPOSAL, userId }, { tx: TX }))
            ).toBe(reason);
        }
        expect(proposalModel.isLinkableUser).not.toHaveBeenCalled();
        expect(proposalModel.setLinkedUser).not.toHaveBeenCalled();
    });

    it('asks the permission before reading', async () => {
        const { service, proposalModel } = world();

        const result = await service.setLinkedUser({
            actor: forbidden,
            id: PROPOSAL,
            userId: CUSTOMER
        });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(proposalModel.isLinkableUser).not.toHaveBeenCalled();
        expect(proposalModel.setLinkedUser).not.toHaveBeenCalled();
    });
});
