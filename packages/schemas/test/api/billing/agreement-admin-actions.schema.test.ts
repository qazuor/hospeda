import { describe, expect, it } from 'vitest';
import {
    AgreementIssueLinkResponseSchema,
    AgreementVersionPublicationResponseSchema,
    AgreementWriteResponseSchema
} from '../../../src/api/billing/agreement-admin-actions.schema';

const versionId = '22222222-2222-4222-8222-222222222222';
describe('agreement action contracts', () => {
    it.each([
        { changeKind: 'INITIAL', applied: true, status: 'OFFERED' },
        { changeKind: 'DECREASE', applied: true, status: 'ACTIVE' },
        { changeKind: 'DECREASE', applied: false, status: 'APPLYING' }
    ])('accepts the publication outcome %j', (outcome) => {
        expect(
            AgreementVersionPublicationResponseSchema.safeParse({ versionId, ...outcome }).success
        ).toBe(true);
    });
    it.each([
        { changeKind: 'INITIAL', applied: true, status: 'ACTIVE' },
        { changeKind: 'DECREASE', applied: false, status: 'ACTIVE' },
        { changeKind: 'DECREASE', applied: true, status: 'APPLYING' }
    ])('refuses contradictory publication states %j', (outcome) => {
        expect(
            AgreementVersionPublicationResponseSchema.safeParse({ versionId, ...outcome }).success
        ).toBe(false);
    });
    it('requires the identity and a complete one-time link response', () => {
        expect(AgreementWriteResponseSchema.safeParse({ versionId }).success).toBe(false);
        expect(
            AgreementIssueLinkResponseSchema.safeParse({ url: 'https://example.test/' }).success
        ).toBe(false);
        expect(
            AgreementIssueLinkResponseSchema.safeParse({
                url: 'https://example.test/',
                expiresAt: '2027-02-01T00:00:00Z',
                locale: 'es'
            }).success
        ).toBe(true);
    });
});
