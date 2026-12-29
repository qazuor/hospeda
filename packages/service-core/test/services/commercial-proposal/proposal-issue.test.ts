/**
 * HOS-3288: issuing a draft freezes it with its PDF, with fake ports and
 * in-memory models. A failing renderer and an oversized PDF leave the draft
 * untouched, and the instant printed is the instant stored.
 */
import { PermissionEnum, PROPOSAL_PDF_MAX_BYTES, RoleEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { ProposalRenderInput } from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { catalog, catalogPlan, stored, storedLine } from './proposal-draft.fixtures.js';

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

const forbidden: Actor = { id: STAFF, roles: [RoleEnum.ADMIN], permissions: [] };

const TX = { marker: 'outer transaction' } as never;

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

/** Content with a real vertical, so a frozen `lines: []` render is caught. */
const CONTENT = stored(
    storedLine({
        vertical: VerticalEnum.ACCOMMODATION,
        planName: 'Plan Guardado',
        entitlements: [
            { key: 'publish_accommodations', label: 'Publicar alojamientos', quota: null }
        ]
    })
);

/** Every field of the draft carries a value no default would produce. */
const DRAFT_VALUES = {
    locale: 'en',
    recipientName: 'Ana',
    recipientEmail: 'ana@example.com',
    recipientCompany: 'Empresa X',
    content: CONTENT,
    amountMinor: 1000,
    currency: 'ARS',
    cycle: 'annual',
    paymentMethod: 'CARD',
    validityDays: 15,
    conditionsText: 'Condiciones puntuales'
} as const;

/** `validUntil` of a draft with `validityDays: 15` issued at `NOW`. */
const VALID_UNTIL = '2026-03-31';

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
              ...DRAFT_VALUES,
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
    // The clock advances on every read: a second read returns a later instant,
    // so "printed" and "stored" can only stay equal if the service reads once.
    let ticks = 0;
    const clock = vi.fn(() => new Date(NOW.getTime() + ticks++ * 1000));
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
            clock,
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
        // What was printed is exactly what was stored, field by field: a
        // hardcoded locale, company, conditions, cycle, method, validity or an
        // emptied `content` would fail here.
        const printed = render.mock.calls[0]?.[0];
        expect(printed).toEqual({
            locale: 'en',
            number: 7,
            versionNumber: 1,
            issuedAt: NOW,
            validUntil: VALID_UNTIL,
            recipientName: 'Ana',
            recipientCompany: 'Empresa X',
            content: CONTENT,
            amountMinor: 1000,
            cycle: 'annual',
            paymentMethod: 'CARD',
            conditionsText: 'Condiciones puntuales',
            isDraft: false
        });
        expect(versionModel.markIssued).toHaveBeenCalledExactlyOnceWith({
            id: DRAFT,
            validUntil: VALID_UNTIL,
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

    it('accepts a PDF of exactly the limit and stores it', async () => {
        const { service, versionModel, documentModel } = world({
            renderBytes: new Uint8Array(PROPOSAL_PDF_MAX_BYTES)
        });

        const result = await service.issue(input(), { tx: TX });

        expect(result.data).toEqual({ id: PROPOSAL, number: 7, versionNumber: 1 });
        expect(versionModel.markIssued).toHaveBeenCalledOnce();
        expect(documentModel.insertDocument).toHaveBeenCalledOnce();
        expect(documentModel.insertDocument.mock.calls[0]?.[0]).toMatchObject({
            values: { byteSize: PROPOSAL_PDF_MAX_BYTES }
        });
    });

    it('asks the permission before reading', async () => {
        const { service, proposalModel, render } = world();

        const result = await service.issue({
            actor: forbidden,
            id: PROPOSAL,
            expectedUpdatedAt: SAVED_AT.toISOString()
        });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(proposalModel.findById).not.toHaveBeenCalled();
        expect(render).not.toHaveBeenCalled();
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
