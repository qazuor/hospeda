/** HOS-3290: the detail of a proposal, erased or not, and what it logs. */
import {
    COMMERCIAL_PROPOSAL_DEFAULTS,
    DirectEmailRecipientStatusEnum,
    PermissionEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { ProposalPlanVersion } from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import { DIRECT_EMAIL_PENDING_MARKER } from '../../../src/services/direct-email/direct-email-send.helpers.js';
import type { Actor } from '../../../src/types/index.js';
import { serviceLogger } from '../../../src/utils/index.js';
import { catalog, catalogPlan, PLAN_VERSION, storedLine } from './proposal-draft.fixtures.js';

const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const STAFF = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a3';
const V1 = '00000000-0000-4000-8000-0000000000c1';
const V2 = '00000000-0000-4000-8000-0000000000c2';
const AT = new Date('2026-03-01T12:00:00.000Z');

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

const version = (id: string, versionNumber: number, status: 'DRAFT' | 'ISSUED') => ({
    proposalId: PROPOSAL,
    createdAt: AT,
    id,
    versionNumber,
    status,
    locale: 'es',
    recipientName: 'Zulema Quiroga',
    recipientEmail: 'zulema@example.com',
    recipientCompany: 'Quiroga SA',
    content: {
        schemaVersion: 1,
        lines: [storedLine({ planName: 'Básico' })],
        items: ['Llamar a Zulema']
    },
    amountMinor: 2500,
    currency: 'ARS',
    cycle: 'monthly',
    paymentMethod: 'CARD',
    validityDays: 15,
    conditionsText: COMMERCIAL_PROPOSAL_DEFAULTS.conditions.es,
    validUntil: status === 'ISSUED' ? '2026-03-16' : null,
    issuedAt: status === 'ISSUED' ? AT : null,
    issuedBy: status === 'ISSUED' ? OTHER : null,
    createdBy: STAFF,
    updatedAt: AT
});

const send = (id: string, status: DirectEmailRecipientStatusEnum, errorMessage: string | null) => ({
    id,
    versionId: V1,
    to: 'zulema@example.com',
    subject: 'Propuesta para Zulema',
    status,
    errorMessage,
    createdAt: AT
});

function service({
    erasedAt = null,
    agreementId = null,
    versions = [version(V2, 2, 'DRAFT'), version(V1, 1, 'ISSUED')],
    found = true,
    emailCopy,
    bases = []
}: {
    erasedAt?: Date | null;
    agreementId?: string | null;
    versions?: ReturnType<typeof version>[];
    found?: boolean;
    bases?: readonly ProposalPlanVersion[];
    emailCopy?: {
        buildDefaultEmail: (input: {
            locale: string;
            recipientName: string;
            number: number;
            validUntil: string;
        }) => { subject: string; bodyJson: unknown };
    };
} = {}) {
    const readCatalog = vi.fn(async () => catalog({ plans: [] }));
    const readPlanVersions = vi.fn(async () => bases);
    const built = new CommercialProposalService(
        {},
        {
            catalogReader: { readCatalog, readPlanVersion: async () => null, readPlanVersions },
            labelResolver: {
                planName: ({ fallback }) => fallback,
                entitlementLabel: ({ key }) => key,
                limitLabel: ({ key }) => key,
                addonName: ({ fallback }) => fallback
            },
            settingsReader: { getProposalDefaults: async () => COMMERCIAL_PROPOSAL_DEFAULTS },
            clock: () => new Date('2026-03-20T12:00:00.000Z'),
            ...(emailCopy ? { emailCopy: emailCopy as never } : {}),
            proposalModel: {
                findById: async () =>
                    found
                        ? {
                              id: PROPOSAL,
                              number: 7,
                              linkedUserId: erasedAt ? null : OTHER,
                              outcome: null,
                              outcomeVersionId: null,
                              outcomeNote: null,
                              outcomeAt: null,
                              outcomeBy: null,
                              erasedAt,
                              agreementId,
                              createdAt: AT,
                              updatedAt: AT
                          }
                        : null,
                findStaffNames: async () => new Map([[STAFF, 'Laura']])
            } as never,
            versionModel: { listByProposal: async () => versions } as never,
            documentModel: {
                findMetaByVersionIds: async () => [
                    { versionId: V1, sha256: 'a'.repeat(64), byteSize: 1234, pdf: 'BYTES' }
                ]
            } as never,
            sendsModel: {
                findByVersionIds: async () => [
                    send(
                        '00000000-0000-4000-8000-0000000000d1',
                        DirectEmailRecipientStatusEnum.FAILED,
                        DIRECT_EMAIL_PENDING_MARKER
                    ),
                    send(
                        '00000000-0000-4000-8000-0000000000d2',
                        DirectEmailRecipientStatusEnum.BOUNCED,
                        'mailbox full'
                    )
                ]
            } as never
        }
    );
    return { service: built, readCatalog, readPlanVersions };
}

describe('CommercialProposalService.getDetail', () => {
    it('returns unadjusted historical grants once per batch and keeps content unchanged', async () => {
        const base: ProposalPlanVersion = {
            ...catalogPlan(),
            vertical: VerticalEnum.ACCOMMODATION,
            current: false,
            sellable: false,
            baseEntitlements: [],
            baseLimits: []
        };
        const { service: built, readPlanVersions } = service({ bases: [base] });
        const result = await built.getDetail({ actor, id: PROPOSAL });
        expect(result.error).toBeUndefined();
        expect(result.data?.draftLineBases).toEqual([
            {
                planVersionId: PLAN_VERSION,
                entitlements: base.entitlements,
                limits: base.limits
            }
        ]);
        expect(readPlanVersions).toHaveBeenCalledExactlyOnceWith({
            planVersionIds: [PLAN_VERSION]
        });
        expect(result.data?.versions[0]?.content).toEqual(version(V2, 2, 'DRAFT').content);
        expect(result.data?.versions[1]).not.toHaveProperty('draftLineBases');
    });

    it('returns null per missing historical version rather than adjusted snapshot values', async () => {
        const result = await service().service.getDetail({ actor, id: PROPOSAL });
        expect(result.data?.draftLineBases).toEqual([null]);
    });
    it('returns versions with document metadata, authors, sends and warnings', async () => {
        const result = await service().service.getDetail({ actor, id: PROPOSAL });

        const data = result.data;
        expect(data).toMatchObject({
            status: 'DRAFT',
            linkedUserId: OTHER,
            defaultEmail: null,
            warnings: [{ code: 'PLAN_RETIRED', path: 'lines.0' }]
        });
        expect(data?.versions.map((entry) => entry.versionNumber)).toEqual([2, 1]);
        expect(data?.versions[0]).toMatchObject({ document: null, sends: [] });
        expect(data?.versions[1]).toMatchObject({
            createdByName: 'Laura',
            issuedByName: null,
            document: { sha256: 'a'.repeat(64), byteSize: 1234 }
        });
        expect(data?.versions[1]?.sends.map(({ status, error }) => [status, error])).toEqual([
            ['unknown', null],
            ['bounced', 'mailbox full']
        ]);
        expect(JSON.stringify(data)).not.toContain('BYTES');
    });

    it('computes no warning without a draft', async () => {
        const { service: built, readCatalog } = service({
            versions: [version(V1, 1, 'ISSUED')]
        });

        const result = await built.getDetail({ actor, id: PROPOSAL });

        expect(result.data).toMatchObject({ status: 'EXPIRED', warnings: [], draftLineBases: [] });
        expect(readCatalog).not.toHaveBeenCalled();
    });

    it('shows a proposal with an agreement as CONVERTED, even with a draft', async () => {
        const result = await service({ agreementId: OTHER }).service.getDetail({
            actor,
            id: PROPOSAL
        });

        expect(result.data?.status).toBe('CONVERTED');
        // The screen links the agreement from this (AC-6.4).
        expect(result.data?.agreementId).toBe(OTHER);
    });

    it('returns an erased proposal with every personal field empty', async () => {
        const erasedAt = new Date('2028-04-01T00:00:00.000Z');

        const result = await service({ erasedAt }).service.getDetail({ actor, id: PROPOSAL });

        expect(result.data).toMatchObject({
            number: 7,
            status: 'ERASED',
            erasedAt,
            linkedUserId: null,
            warnings: [],
            draftLineBases: []
        });
        expect(result.data?.versions[1]).toMatchObject({
            recipientName: '',
            recipientEmail: '',
            recipientCompany: null,
            amountMinor: 2500,
            content: { items: [] }
        });
        expect(JSON.stringify(result.data)).not.toMatch(/zulema|Quiroga|mailbox/i);
    });

    it('refuses an unknown id', async () => {
        const result = await service({ found: false }).service.getDetail({ actor, id: PROPOSAL });

        expect(result.error?.reason).toBe('PROPOSAL_NOT_FOUND');
    });

    it('builds the default email from the latest issued version', async () => {
        const buildDefaultEmail = vi.fn(() => ({
            subject: 'Propuesta P-0007',
            bodyJson: { type: 'doc', content: [] }
        }));
        const built = service({ emailCopy: { buildDefaultEmail } }).service;

        const result = await built.getDetail({ actor, id: PROPOSAL });

        expect(result.data?.defaultEmail).toEqual({
            subject: 'Propuesta P-0007',
            bodyJson: { type: 'doc', content: [] }
        });
        // The issued version is v1, with the recipient and its validity date.
        expect(buildDefaultEmail).toHaveBeenCalledExactlyOnceWith({
            locale: 'es',
            recipientName: 'Zulema Quiroga',
            number: 7,
            validUntil: '2026-03-16'
        });
    });

    it('leaves the default email null on an erased proposal', async () => {
        const buildDefaultEmail = vi.fn(() => ({
            subject: 'x',
            bodyJson: { type: 'doc', content: [] }
        }));
        const built = service({
            erasedAt: new Date('2026-03-18T00:00:00.000Z'),
            emailCopy: { buildDefaultEmail }
        }).service;

        const result = await built.getDetail({ actor, id: PROPOSAL });

        expect(result.data?.defaultEmail).toBeNull();
        expect(buildDefaultEmail).not.toHaveBeenCalled();
    });

    it('leaves the default email null without an issued version', async () => {
        const buildDefaultEmail = vi.fn(() => ({
            subject: 'x',
            bodyJson: { type: 'doc', content: [] }
        }));
        const built = service({
            versions: [version(V2, 2, 'DRAFT')],
            emailCopy: { buildDefaultEmail }
        }).service;

        const result = await built.getDetail({ actor, id: PROPOSAL });

        expect(result.data?.defaultEmail).toBeNull();
        expect(buildDefaultEmail).not.toHaveBeenCalled();
    });

    it('logs only the id, never a name, an email, an amount or the PDF', async () => {
        const logger = serviceLogger as unknown as Record<string, (...args: unknown[]) => void>;
        const spies = ['info', 'debug', 'warn', 'error', 'log']
            .filter((level) => typeof logger[level] === 'function')
            .map((level) => vi.spyOn(logger, level));

        await service().service.getDetail({ actor, id: PROPOSAL });

        const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
        expect(logged).toContain(PROPOSAL);
        expect(logged).not.toMatch(/zulema|Quiroga|amountMinor|sha256|BYTES/i);
        for (const spy of spies) spy.mockRestore();
    });
});
