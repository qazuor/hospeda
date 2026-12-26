/**
 * HOS-3288: issuing a draft freezes it with its PDF, with fake ports and
 * in-memory models. A failing renderer and an oversized PDF leave the draft
 * untouched, and the instant printed is the instant stored.
 */
import { PermissionEnum, PROPOSAL_PDF_MAX_BYTES, RoleEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { ProposalRenderInput } from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { catalog, catalogPlan, stored } from './proposal-draft.fixtures.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const DRAFT = '00000000-0000-4000-8000-0000000000c1';

const NOW = new Date('2026-03-17T02:30:00.000Z');
const SAVED_AT = new Date('2026-03-01T10:00:00.123Z');

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

const TX = { marker: 'outer transaction' } as never;

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

interface World {
    readonly proposal?: { erasedAt: Date | null } | null;
    readonly draft?: boolean;
    readonly changed?: boolean;
    readonly renderBytes?: Uint8Array;
}

/** A service over in-memory models that record every write. */
function world({
    proposal = { erasedAt: null },
    draft: hasDraft = true,
    changed = false,
    renderBytes = PDF
}: World = {}) {
    const storedDraft = hasDraft
        ? {
              id: DRAFT,
              proposalId: PROPOSAL,
              versionNumber: 1,
              status: 'DRAFT',
              locale: 'es',
              recipientName: 'Ana',
              recipientEmail: 'ana@example.com',
              recipientCompany: null,
              content: stored(),
              amountMinor: 1000,
              currency: 'ARS',
              cycle: 'monthly',
              paymentMethod: 'MANUAL',
              validityDays: 15,
              conditionsText: 'kept conditions',
              validUntil: null,
              issuedAt: null,
              issuedBy: null,
              createdBy: STAFF,
              createdAt: SAVED_AT,
              updatedAt: changed ? new Date(SAVED_AT.getTime() + 1) : SAVED_AT
          }
        : null;
    const row = proposal ? { id: PROPOSAL, number: 7, ...proposal } : null;

    const proposalModel = {
        findById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        lockById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? row : null)),
        clearOutcome: vi.fn(async (_input: unknown) => true),
        touchActivity: vi.fn(async (_input: unknown) => true)
    };
    const versionModel = {
        findDraft: vi.fn(async () => storedDraft),
        markIssued: vi.fn(async (_input: unknown) => ({
            id: DRAFT,
            versionNumber: 1,
            status: 'ISSUED'
        }))
    };
    const documentModel = {
        insertDocument: vi.fn(async (_input: unknown) => ({
            versionId: DRAFT,
            sha256: 'a'.repeat(64),
            byteSize: renderBytes.byteLength
        }))
    };
    const render = vi.fn(async (_input: ProposalRenderInput) => renderBytes);
    const service = new CommercialProposalService(
        {},
        {
            catalogReader: {
                readCatalog: vi.fn(async () => catalog()),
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
            renderer: { render } as never,
            proposalModel: proposalModel as never,
            versionModel: versionModel as never,
            documentModel: documentModel as never
        }
    );
    return { service, proposalModel, versionModel, documentModel, render };
}

const input = (expectedUpdatedAt = SAVED_AT.toISOString()) => ({
    actor,
    id: PROPOSAL,
    expectedUpdatedAt
});

describe('CommercialProposalService.issue', () => {
    it('prints and stores the same instant, and writes the PDF with its hash in one go', async () => {
        const { service, proposalModel, versionModel, documentModel, render } = world();

        const result = await service.issue(input(), { tx: TX });

        expect(result.data).toEqual({ id: PROPOSAL, number: 7, versionNumber: 1 });
        const printed = render.mock.calls[0]?.[0];
        expect(printed).toMatchObject({
            number: 7,
            versionNumber: 1,
            issuedAt: NOW,
            isDraft: false,
            recipientName: 'Ana',
            amountMinor: 1000
        });
        const validUntil = printed?.validUntil as string;
        expect(validUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(versionModel.markIssued).toHaveBeenCalledExactlyOnceWith({
            id: DRAFT,
            validUntil,
            issuedAt: NOW,
            issuedBy: STAFF,
            tx: TX
        });
        expect(documentModel.insertDocument).toHaveBeenCalledExactlyOnceWith({
            values: {
                versionId: DRAFT,
                pdf: expect.any(Uint8Array),
                sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
                byteSize: PDF.byteLength
            },
            tx: TX
        });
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

    it('keeps the draft and writes no document when the renderer fails', async () => {
        const { service, versionModel, documentModel, render } = world();
        render.mockRejectedValueOnce(new Error('font missing'));

        const result = await service.issue(input());

        expect(result.error?.code).toBe('INTERNAL_ERROR');
        expect(versionModel.markIssued).not.toHaveBeenCalled();
        expect(documentModel.insertDocument).not.toHaveBeenCalled();
    });

    it('refuses a PDF over the limit and writes nothing', async () => {
        const { service, versionModel, documentModel } = world({
            renderBytes: new Uint8Array(PROPOSAL_PDF_MAX_BYTES + 1)
        });

        const result = await service.issue(input());

        expect(result.error?.reason).toBe('PROPOSAL_PDF_TOO_LARGE');
        expect(versionModel.markIssued).not.toHaveBeenCalled();
        expect(documentModel.insertDocument).not.toHaveBeenCalled();
    });

    it.each([
        ['an unknown id', { proposal: null }, 'PROPOSAL_NOT_FOUND'],
        ['an erased proposal', { proposal: { erasedAt: NOW } }, 'PROPOSAL_ERASED'],
        ['no draft', { draft: false }, 'PROPOSAL_NO_DRAFT'],
        ['a changed draft', { changed: true }, 'PROPOSAL_DRAFT_CHANGED']
    ] as const)('refuses %s before rendering', async (_name, state, reason) => {
        const { service, render } = world(state);

        const result = await service.issue(input());

        expect(result.error?.reason).toBe(reason);
        expect(render).not.toHaveBeenCalled();
    });
});
