/**
 * HOS-3289: the answer of a proposal, with fake ports, in-memory models and a
 * fixed clock. The action table of section 11 is exercised per state: a draft,
 * no issued version, an older version, an answer already set and an expired
 * version all refuse in order; rejecting an expired version and undoing succeed.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';
import { catalog, catalogPlan } from './proposal-draft.fixtures.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const LATEST = '00000000-0000-4000-8000-0000000000c1';
const AGREEMENT = '00000000-0000-4000-8000-0000000000e1';

const NOW = new Date('2026-03-17T02:30:00.000Z');

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

const forbidden: Actor = { id: STAFF, roles: [RoleEnum.ADMIN], permissions: [] };

const TX = { marker: 'outer transaction' } as never;

afterEach(() => {
    setLogger(serviceLogger);
});

interface World {
    readonly found?: boolean;
    readonly erased?: boolean;
    readonly converted?: boolean;
    readonly outcome?: 'ACCEPTED' | 'REJECTED' | null;
    readonly draft?: boolean;
    readonly issued?: { versionNumber: number; validUntil: string } | null;
}

function world({
    found = true,
    erased = false,
    converted = false,
    outcome = null,
    draft = false,
    issued = { versionNumber: 1, validUntil: '2026-03-20' }
}: World = {}) {
    const row = {
        id: PROPOSAL,
        number: 7,
        outcome,
        outcomeVersionId: LATEST,
        erasedAt: erased ? NOW : null,
        agreementId: converted ? AGREEMENT : null
    };
    const proposalModel = {
        findById: vi.fn(async ({ id }: { id: string }) => (found && id === PROPOSAL ? row : null)),
        lockById: vi.fn(async ({ id }: { id: string }) => (found && id === PROPOSAL ? row : null)),
        setOutcome: vi.fn(async (_input: unknown) => true),
        clearOutcome: vi.fn(async (_input: unknown) => true),
        touchActivity: vi.fn(async (_input: unknown) => true)
    };
    const versionModel = {
        // A newer version first: the undone one is found by id, not by position.
        listByProposal: vi.fn(async () => [
            { id: 'newer', versionNumber: 2 },
            { id: LATEST, versionNumber: 1 }
        ]),
        findDraft: vi.fn(async () => (draft ? { versionNumber: 2 } : null)),
        findLatestIssued: vi.fn(async () =>
            issued ? { id: LATEST, ...issued, status: 'ISSUED' } : null
        )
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
            proposalModel: proposalModel as never,
            versionModel: versionModel as never
        }
    );
    return { service, proposalModel, versionModel };
}

async function refused(call: Promise<unknown>): Promise<string | undefined> {
    return call.then(
        () => {
            throw new Error('expected a refusal');
        },
        (error: { reason?: string }) => error.reason
    );
}

describe('CommercialProposalService.setOutcome', () => {
    it('stores the answer, the version, the person, the clock instant and the note', async () => {
        const { service, proposalModel } = world();

        const result = await service.setOutcome(
            { actor, id: PROPOSAL, versionNumber: 1, outcome: 'ACCEPTED', note: 'Sí, aceptamos' },
            { tx: TX }
        );

        expect(result.data).toEqual({ id: PROPOSAL, number: 7, versionNumber: 1 });
        expect(proposalModel.setOutcome).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            values: {
                outcome: 'ACCEPTED',
                outcomeVersionId: LATEST,
                outcomeNote: 'Sí, aceptamos',
                outcomeAt: NOW,
                outcomeBy: STAFF
            },
            tx: TX
        });
        expect(proposalModel.touchActivity).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            at: NOW,
            tx: TX
        });
    });

    it('stores a null note when none is given', async () => {
        const { service, proposalModel } = world();

        await service.setOutcome(
            { actor, id: PROPOSAL, versionNumber: 1, outcome: 'REJECTED' },
            { tx: TX }
        );

        expect(proposalModel.setOutcome.mock.calls[0]?.[0]).toMatchObject({
            values: { outcomeNote: null }
        });
    });

    it.each([
        ['an erased one, even converted', { erased: true, converted: true }, 'PROPOSAL_ERASED'],
        [
            'a converted one before its state',
            { converted: true, draft: true, outcome: 'ACCEPTED' },
            'PROPOSAL_ALREADY_CONVERTED'
        ],
        ['an open draft', { draft: true }, 'PROPOSAL_DRAFT_EXISTS'],
        ['no issued version', { issued: null }, 'PROPOSAL_NOT_ISSUED'],
        [
            'a version that is not the latest',
            { issued: { versionNumber: 3, validUntil: '2026-03-20' } },
            'PROPOSAL_NOT_LATEST_VERSION'
        ],
        ['an answer already set', { outcome: 'ACCEPTED' }, 'PROPOSAL_OUTCOME_ALREADY_SET']
    ] as const)('refuses %s', async (_name, state, reason) => {
        const { service, proposalModel } = world(state);

        expect(
            await refused(
                service.setOutcome(
                    { actor, id: PROPOSAL, versionNumber: 1, outcome: 'ACCEPTED' },
                    { tx: TX }
                )
            )
        ).toBe(reason);
        expect(proposalModel.setOutcome).not.toHaveBeenCalled();
    });

    it('refuses accepting an expired version but allows rejecting it', async () => {
        const expired = world({ issued: { versionNumber: 1, validUntil: '2026-03-15' } });

        expect(
            await refused(
                expired.service.setOutcome(
                    { actor, id: PROPOSAL, versionNumber: 1, outcome: 'ACCEPTED' },
                    { tx: TX }
                )
            )
        ).toBe('PROPOSAL_EXPIRED');
        expect(expired.proposalModel.setOutcome).not.toHaveBeenCalled();

        const rejected = world({ issued: { versionNumber: 1, validUntil: '2026-03-15' } });
        const result = await rejected.service.setOutcome(
            { actor, id: PROPOSAL, versionNumber: 1, outcome: 'REJECTED' },
            { tx: TX }
        );
        expect(result.data).toEqual({ id: PROPOSAL, number: 7, versionNumber: 1 });
    });

    it('refuses the open draft before an older version, when both hold', async () => {
        const both = world({ draft: true, issued: { versionNumber: 3, validUntil: '2026-03-20' } });

        expect(
            await refused(
                both.service.setOutcome(
                    { actor, id: PROPOSAL, versionNumber: 1, outcome: 'ACCEPTED' },
                    { tx: TX }
                )
            )
        ).toBe('PROPOSAL_DRAFT_EXISTS');
    });

    it('refuses a version that is not the latest before the answer already set, when both hold', async () => {
        const both = world({
            outcome: 'ACCEPTED',
            issued: { versionNumber: 3, validUntil: '2026-03-20' }
        });

        expect(
            await refused(
                both.service.setOutcome(
                    { actor, id: PROPOSAL, versionNumber: 1, outcome: 'ACCEPTED' },
                    { tx: TX }
                )
            )
        ).toBe('PROPOSAL_NOT_LATEST_VERSION');
    });

    it('refuses the answer already set before the expiry, when both hold', async () => {
        const both = world({
            outcome: 'ACCEPTED',
            issued: { versionNumber: 1, validUntil: '2026-03-15' }
        });

        expect(
            await refused(
                both.service.setOutcome(
                    { actor, id: PROPOSAL, versionNumber: 1, outcome: 'ACCEPTED' },
                    { tx: TX }
                )
            )
        ).toBe('PROPOSAL_OUTCOME_ALREADY_SET');
    });

    it('asks the permission before reading', async () => {
        const { service, versionModel } = world();

        const result = await service.setOutcome({
            actor: forbidden,
            id: PROPOSAL,
            versionNumber: 1,
            outcome: 'ACCEPTED'
        });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(versionModel.findDraft).not.toHaveBeenCalled();
    });

    it('never logs the note of the answer', async () => {
        const logged: unknown[] = [];
        setLogger(
            new Proxy(serviceLogger, {
                get:
                    () =>
                    (...args: unknown[]) =>
                        logged.push(args)
            })
        );
        const { service } = world();

        await service.setOutcome(
            { actor, id: PROPOSAL, versionNumber: 1, outcome: 'ACCEPTED', note: 'Nota Secreta' },
            { tx: TX }
        );

        const text = JSON.stringify(logged);
        expect(logged.length).toBeGreaterThan(0);
        expect(text).not.toContain('Nota Secreta');
    });
});

describe('CommercialProposalService.clearOutcome', () => {
    it('clears the answer and records the activity', async () => {
        const { service, proposalModel } = world({ outcome: 'ACCEPTED' });

        const result = await service.clearOutcome({ actor, id: PROPOSAL }, { tx: TX });

        expect(result.data).toEqual({ id: PROPOSAL, number: 7, versionNumber: 1 });
        expect(proposalModel.clearOutcome).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            tx: TX
        });
        expect(proposalModel.touchActivity).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            at: NOW,
            tx: TX
        });
    });

    it.each([
        ['an unknown id', { found: false }, 'PROPOSAL_NOT_FOUND'],
        ['a converted one', { converted: true, outcome: 'ACCEPTED' }, 'PROPOSAL_ALREADY_CONVERTED'],
        ['no answer', { outcome: null }, 'PROPOSAL_NO_OUTCOME']
    ] as const)('refuses %s', async (_name, state, reason) => {
        const { service, proposalModel } = world(state);

        expect(await refused(service.clearOutcome({ actor, id: PROPOSAL }, { tx: TX }))).toBe(
            reason
        );
        expect(proposalModel.clearOutcome).not.toHaveBeenCalled();
    });

    it('refuses with a typed error when the answered version is missing', async () => {
        const { service, proposalModel, versionModel } = world({ outcome: 'ACCEPTED' });
        versionModel.listByProposal.mockResolvedValue([{ id: 'newer', versionNumber: 2 }]);

        // Inside a caller's transaction the refusal is thrown, so it rolls back.
        await expect(
            service.clearOutcome({ actor, id: PROPOSAL }, { tx: TX })
        ).rejects.toMatchObject({
            code: 'INTERNAL_ERROR',
            message: 'The answered version of the proposal is missing'
        });
        expect(proposalModel.clearOutcome).not.toHaveBeenCalled();
    });

    it('asks the permission before reading', async () => {
        const { service, proposalModel } = world({ outcome: 'ACCEPTED' });

        const result = await service.clearOutcome({ actor: forbidden, id: PROPOSAL });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(proposalModel.clearOutcome).not.toHaveBeenCalled();
    });
});
