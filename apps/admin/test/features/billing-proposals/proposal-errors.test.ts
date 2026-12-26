import { COMMERCIAL_PROPOSAL_REASONS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    COMMERCIAL_PROPOSAL_ERROR_KEYS,
    getProposalErrorKey
} from '@/features/billing-proposals/lib/proposal-errors';
import { ApiError } from '@/lib/errors';
import en from '../../../../../packages/i18n/src/locales/en/admin-commercial-proposals.json';
import es from '../../../../../packages/i18n/src/locales/es/admin-commercial-proposals.json';
import pt from '../../../../../packages/i18n/src/locales/pt/admin-commercial-proposals.json';

const locales = { es, en, pt } as const;

const valueAtPath = ({ source, path }: { readonly source: unknown; readonly path: string }) => {
    let value = source;
    for (const segment of path.split('.')) {
        if (!value || typeof value !== 'object') return undefined;
        value = (value as Record<string, unknown>)[segment];
    }
    return value;
};

describe('commercial proposal errors (HOS-3299)', () => {
    it.each([
        ['DIRECT_EMAIL_SENDER_EMAIL_MISSING', 'senderEmailMissing'],
        ['DIRECT_EMAIL_NOT_CONFIGURED', 'emailNotConfigured']
    ])('maps sender failure %s to actionable copy', (reason, key) => {
        const error = new ApiError('Send failed', { status: 400, body: { error: { reason } } });
        expect(getProposalErrorKey({ error })).toBe(`admin-commercial-proposals.errors.${key}`);
    });
    it('has actionable localized copy for every API reason', () => {
        for (const reason of Object.values(COMMERCIAL_PROPOSAL_REASONS)) {
            const key = COMMERCIAL_PROPOSAL_ERROR_KEYS[reason];
            const localPath = key.replace('admin-commercial-proposals.', '');
            for (const locale of Object.values(locales)) {
                expect(
                    valueAtPath({ source: locale, path: localPath }),
                    `${reason} -> ${key}`
                ).toEqual(expect.any(String));
            }
        }
    });

    it('maps a known API reason instead of exposing it', () => {
        const error = new ApiError('Conflict', {
            status: 409,
            body: { error: { reason: 'PROPOSAL_EXPIRED' } }
        });

        expect(getProposalErrorKey({ error })).toBe(
            'admin-commercial-proposals.errors.proposalExpired'
        );
        expect(getProposalErrorKey({ error })).not.toContain('PROPOSAL_EXPIRED');
    });

    it('uses generic copy for an unknown reason or thrown value', () => {
        const error = new ApiError('Conflict', {
            status: 409,
            body: { error: { reason: 'FUTURE_REASON' } }
        });
        expect(getProposalErrorKey({ error })).toBe('admin-commercial-proposals.errors.generic');
        expect(getProposalErrorKey({ error: new Error('offline') })).toBe(
            'admin-commercial-proposals.errors.generic'
        );
    });
});
