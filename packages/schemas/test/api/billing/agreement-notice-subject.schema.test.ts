import { describe, expect, it } from 'vitest';
import { AgreementNoticeSubjectSchema } from '../../../src/api/billing/agreement-notice-subject.schema.js';

const agreement = { tradeName: 'Costa', lines: [{ vertical: 'venue', planName: 'Noche Plus' }] };

describe('AgreementNoticeSubjectSchema accountUnclaimed (HOS-3368)', () => {
    it('reads a row enqueued before the flag existed as a claimed account', () => {
        expect(AgreementNoticeSubjectSchema.parse({ agreement }).accountUnclaimed).toBe(false);
    });

    it('keeps the flag that was read when the mail was enqueued', () => {
        expect(
            AgreementNoticeSubjectSchema.parse({ agreement, accountUnclaimed: true })
                .accountUnclaimed
        ).toBe(true);
    });

    it('refuses a flag that is not a boolean, and unknown keys', () => {
        for (const extra of [
            { accountUnclaimed: null },
            { accountUnclaimed: 'no' },
            { email: 'x' }
        ])
            expect(AgreementNoticeSubjectSchema.safeParse({ agreement, ...extra }).success).toBe(
                false
            );
    });
});
