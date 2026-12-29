import { describe, expect, it } from 'vitest';
import { isPseudonymizedEmail } from '@/features/users/utils/is-pseudonymized-email';

describe('isPseudonymizedEmail', () => {
    it('detects the pseudonym mailbox of a closed account, ignoring case', () => {
        expect(
            isPseudonymizedEmail({
                email: 'deleted-44444444-4444-4444-8444-444444444444@pseudonym.invalid'
            })
        ).toBe(true);
        expect(isPseudonymizedEmail({ email: 'Deleted-ABC@PSEUDONYM.INVALID' })).toBe(true);
    });

    it('accepts a real mailbox', () => {
        expect(isPseudonymizedEmail({ email: 'person@example.com' })).toBe(false);
        expect(isPseudonymizedEmail({ email: 'deleted-someone@example.com' })).toBe(false);
    });

    it('treats a missing email as not pseudonymized', () => {
        expect(isPseudonymizedEmail({ email: null })).toBe(false);
        expect(isPseudonymizedEmail({ email: undefined })).toBe(false);
    });
});
