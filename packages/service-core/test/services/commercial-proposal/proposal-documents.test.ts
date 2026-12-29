/**
 * HOS-3293: reading the PDF of a version, with fake ports and in-memory models.
 * An issued version returns its stored bytes only when the hash matches; a
 * draft is rendered with a watermark and the dates it would have if issued
 * today, and nothing is stored.
 */
import { createHash } from 'node:crypto';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { ProposalRenderInput } from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { catalog, catalogPlan, stored } from './proposal-draft.fixtures.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const VERSION = '00000000-0000-4000-8000-0000000000c1';

const NOW = new Date('2026-03-17T02:30:00.000Z');

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

const forbidden: Actor = { id: STAFF, roles: [RoleEnum.ADMIN], permissions: [] };

const STORED_PDF = new Uint8Array(Buffer.from('hospeda-stored-pdf'));
const RENDERED_PDF = new Uint8Array(Buffer.from('hospeda-rendered-pdf'));

interface World {
    readonly found?: boolean;
    readonly erased?: boolean;
    readonly status?: 'DRAFT' | 'ISSUED';
    readonly document?: { pdf: Buffer; sha256: string } | null;
    readonly renderBytes?: Uint8Array;
}

function world({
    found = true,
    erased = false,
    status = 'ISSUED',
    document = {
        pdf: Buffer.from(STORED_PDF),
        sha256: createHash('sha256').update(STORED_PDF).digest('hex')
    },
    renderBytes = RENDERED_PDF
}: World = {}) {
    const proposal = found
        ? {
              id: PROPOSAL,
              number: 7,
              erasedAt: erased ? NOW : null,
              outcome: null
          }
        : null;
    const version = found
        ? {
              id: VERSION,
              proposalId: PROPOSAL,
              versionNumber: 1,
              status,
              locale: 'es',
              recipientName: 'Ana',
              recipientEmail: 'ana@example.com',
              recipientCompany: null,
              content: stored(),
              amountMinor: 1000,
              cycle: 'monthly',
              paymentMethod: 'MANUAL',
              validityDays: 15,
              conditionsText: 'cond',
              issuedAt: status === 'ISSUED' ? NOW : null
          }
        : null;

    const proposalModel = {
        findById: vi.fn(async () => proposal)
    };
    const versionModel = {
        findByNumber: vi.fn(async () => version)
    };
    const documentModel = {
        findByVersionId: vi.fn(async () => document),
        insertDocument: vi.fn(async () => undefined)
    };
    const render = vi.fn(async (_input: ProposalRenderInput) => renderBytes);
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
            renderer: { render } as never,
            proposalModel: proposalModel as never,
            versionModel: versionModel as never,
            documentModel: documentModel as never
        }
    );
    return { service, render, documentModel };
}

const input = () => ({ actor, id: PROPOSAL, versionNumber: 1 });

describe('CommercialProposalService.getVersionPdf', () => {
    it('returns the stored bytes of an issued version whose hash matches', async () => {
        const { service, render } = world();

        const result = await service.getVersionPdf(input());

        expect(result.data).toMatchObject({ locale: 'es', number: 7, versionNumber: 1 });
        expect(Buffer.from(result.data?.bytes as Uint8Array).equals(Buffer.from(STORED_PDF))).toBe(
            true
        );
        expect(render).not.toHaveBeenCalled();
    });

    it('fails with an internal error when the hash does not match, without the bytes', async () => {
        const { service } = world({
            document: { pdf: Buffer.from(STORED_PDF), sha256: 'f'.repeat(64) }
        });

        const result = await service.getVersionPdf(input());

        expect(result.error?.code).toBe('INTERNAL_ERROR');
        expect(JSON.stringify(result)).not.toContain('hospeda-stored-pdf');
    });

    it('renders a draft with a watermark and the dates of today, storing nothing', async () => {
        const { service, render, documentModel } = world({ status: 'DRAFT', document: null });

        const result = await service.getVersionPdf(input());

        expect(result.data?.bytes).toEqual(RENDERED_PDF);
        expect(result.data).toMatchObject({ locale: 'es', number: 7, versionNumber: 1 });
        expect(render).toHaveBeenCalledExactlyOnceWith({
            locale: 'es',
            number: 7,
            versionNumber: 1,
            issuedAt: NOW,
            validUntil: '2026-03-31',
            recipientName: 'Ana',
            recipientCompany: null,
            content: stored(),
            amountMinor: 1000,
            cycle: 'monthly',
            paymentMethod: 'MANUAL',
            conditionsText: 'cond',
            isDraft: true
        });
        expect(documentModel.insertDocument).not.toHaveBeenCalled();
    });

    it('refuses an unknown proposal and an erased proposal', async () => {
        const notFound = await world({ found: false }).service.getVersionPdf(input());
        expect(notFound.error?.reason).toBe('PROPOSAL_NOT_FOUND');

        const erased = await world({ erased: true }).service.getVersionPdf(input());
        expect(erased.error?.reason).toBe('PROPOSAL_ERASED');
    });

    it('asks the permission before reading', async () => {
        const { service, documentModel, render } = world();

        const result = await service.getVersionPdf({
            actor: forbidden,
            id: PROPOSAL,
            versionNumber: 1
        });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(documentModel.findByVersionId).not.toHaveBeenCalled();
        expect(render).not.toHaveBeenCalled();
    });
});
