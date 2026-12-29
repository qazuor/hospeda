import {
    type CommercialProposalDetail,
    type CommercialProposalVersion,
    VerticalEnum
} from '@repo/schemas';

/** Complete immutable version used by send interaction tests. */
export const sendVersion: CommercialProposalVersion = {
    id: '11111111-1111-4111-8111-111111111111',
    versionNumber: 1,
    status: 'ISSUED',
    locale: 'es',
    recipientName: 'Ana',
    recipientEmail: 'ana@example.test',
    recipientCompany: null,
    content: {
        schemaVersion: 1,
        lines: [
            {
                vertical: VerticalEnum.PARTNER,
                planId: '11111111-1111-4111-8111-111111111111',
                planVersionId: '11111111-1111-4111-8111-111111111111',
                planName: 'Internal',
                adjusted: false,
                entitlements: [],
                limits: [],
                complements: []
            }
        ],
        items: []
    },
    amountMinor: 10000,
    currency: 'ARS',
    cycle: 'monthly',
    paymentMethod: 'MANUAL',
    validityDays: 15,
    conditionsText: 'Terms',
    validUntil: '2099-12-31',
    issuedAt: new Date('2026-12-01'),
    issuedByName: 'Staff',
    createdByName: 'Staff',
    updatedAt: new Date('2026-12-01'),
    document: { sha256: 'stored', byteSize: 512 },
    sends: []
};

/** Proposal with localized send defaults. */
export const sendProposal: CommercialProposalDetail = {
    id: sendVersion.id,
    number: 42,
    status: 'ISSUED',
    showsOutcome: null,
    linkedUserId: null,
    outcome: null,
    outcomeVersionNumber: null,
    outcomeNote: null,
    outcomeAt: null,
    outcomeByName: null,
    erasedAt: null,
    createdAt: new Date('2026-12-01'),
    updatedAt: new Date('2026-12-01'),
    versions: [sendVersion],
    warnings: [],
    draftLineBases: [],
    defaultEmail: {
        subject: 'Proposal',
        bodyJson: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
        }
    }
};
