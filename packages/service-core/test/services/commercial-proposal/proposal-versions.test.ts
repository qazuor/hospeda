/**
 * HOS-3289: opening a new version, with fake ports and in-memory models. The
 * draft is a field-by-field copy of the latest issued version, the activity is
 * recorded and the answer is left alone (issuing clears it). A draft already
 * open or no issued version refuse before any write, and the permission is
 * asked before reading.
 */
import { PermissionEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { catalog, catalogPlan, stored, storedLine } from './proposal-draft.fixtures.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const LATEST = '00000000-0000-4000-8000-0000000000c1';

const NOW = new Date('2026-03-17T02:30:00.000Z');

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

const forbidden: Actor = { id: STAFF, roles: [RoleEnum.ADMIN], permissions: [] };

const TX = { marker: 'outer transaction' } as never;

/** A stored latest version whose fields no default would produce. */
const CONTENT = stored(
    storedLine({
        vertical: VerticalEnum.ACCOMMODATION,
        planName: 'Plan Guardado',
        entitlements: [
            { key: 'publish_accommodations', label: 'Publicar alojamientos', quota: null }
        ]
    })
);

const LATEST_VERSION = {
    id: LATEST,
    proposalId: PROPOSAL,
    versionNumber: 2,
    status: 'ISSUED',
    locale: 'en',
    recipientName: 'Ana',
    recipientEmail: 'ana@example.com',
    recipientCompany: 'Empresa X',
    content: CONTENT,
    amountMinor: 2000,
    currency: 'ARS',
    cycle: 'annual',
    paymentMethod: 'CARD',
    validityDays: 20,
    conditionsText: 'Condiciones puntuales'
} as const;

interface World {
    readonly found?: boolean;
    readonly erased?: boolean;
    readonly converted?: boolean;
    readonly draft?: boolean;
    readonly latest?: typeof LATEST_VERSION | null;
}

function world({
    found = true,
    erased = false,
    converted = false,
    draft = false,
    latest = LATEST_VERSION
}: World = {}) {
    const row = found
        ? {
              id: PROPOSAL,
              number: 7,
              erasedAt: erased ? NOW : null,
              agreementId: converted ? 'agreement-id' : null
          }
        : null;
    const proposalModel = {
        findById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        lockById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        touchActivity: vi.fn(async (_input: unknown) => true),
        clearOutcome: vi.fn(async (_input: unknown) => true)
    };
    const versionModel = {
        findDraft: vi.fn(async () => (draft ? { id: 'draft-id', versionNumber: 3 } : null)),
        findLatestIssued: vi.fn(async () => latest),
        insertDraft: vi.fn(async ({ values }: { values: Record<string, unknown> }) => ({
            inserted: true,
            version: { versionNumber: 3, updatedAt: NOW }
        }))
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

describe('CommercialProposalService.createVersion', () => {
    it('copies the latest version field by field and records the activity', async () => {
        const { service, proposalModel, versionModel } = world();

        const result = await service.createVersion({ actor, id: PROPOSAL }, { tx: TX });

        expect(result.data).toEqual({
            id: PROPOSAL,
            number: 7,
            versionNumber: 3,
            updatedAt: NOW
        });
        expect(versionModel.insertDraft).toHaveBeenCalledExactlyOnceWith({
            values: {
                proposalId: PROPOSAL,
                versionNumber: 3,
                createdBy: STAFF,
                locale: 'en',
                recipientName: 'Ana',
                recipientEmail: 'ana@example.com',
                recipientCompany: 'Empresa X',
                content: CONTENT,
                amountMinor: 2000,
                cycle: 'annual',
                paymentMethod: 'CARD',
                validityDays: 20,
                conditionsText: 'Condiciones puntuales'
            },
            tx: TX
        });
        expect(proposalModel.touchActivity).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            at: NOW,
            tx: TX
        });
        expect(proposalModel.clearOutcome).not.toHaveBeenCalled();
    });

    it('asks the permission before reading', async () => {
        const { service, versionModel } = world();

        const result = await service.createVersion({ actor: forbidden, id: PROPOSAL });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(versionModel.findDraft).not.toHaveBeenCalled();
    });

    it.each([
        ['an unknown proposal', { found: false }, 'PROPOSAL_NOT_FOUND'],
        ['an erased proposal', { erased: true }, 'PROPOSAL_ERASED'],
        [
            'a converted proposal before its open draft',
            { converted: true, draft: true },
            'PROPOSAL_ALREADY_CONVERTED'
        ],
        ['an open draft', { draft: true }, 'PROPOSAL_DRAFT_EXISTS'],
        ['no issued version', { latest: null }, 'PROPOSAL_NOT_ISSUED']
    ] as const)('refuses %s', async (_name, state, reason) => {
        const { service, versionModel } = world(state);

        expect(await refused(service.createVersion({ actor, id: PROPOSAL }, { tx: TX }))).toBe(
            reason
        );
        expect(versionModel.insertDraft).not.toHaveBeenCalled();
    });
});
