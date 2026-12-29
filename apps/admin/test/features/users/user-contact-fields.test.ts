/**
 * HOS-3882 (F1.9): the admin user form stores the website under
 * `profile.website` — the key the API schema and the web read — and clears it
 * with `null` (`sendNullWhenCleared`), because `users.profile` is a merged
 * JSONB column where omission keeps the stored value.
 */
import { UserUpdateInputSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { createContactConsolidatedSection } from '@/features/users/config/sections/contact.consolidated';

describe('user contact section — website field (HOS-3882)', () => {
    const websiteField = createContactConsolidatedSection().fields.find(
        (field) => field.id === 'profile.website'
    );

    it('names the field after the profile.website schema key', () => {
        expect(websiteField).toBeDefined();
        expect(websiteField?.id).toBe('profile.website');
    });

    it('sends null when the stored website is cleared', () => {
        expect(websiteField?.sendNullWhenCleared).toBe(true);
    });

    it('the edit schema accepts profile.website with a value and with null', () => {
        const withValue = UserUpdateInputSchema.safeParse({
            profile: { website: 'https://www.ejemplo.com' }
        });
        const withNull = UserUpdateInputSchema.safeParse({ profile: { website: null } });

        expect(withValue.success).toBe(true);
        expect(withNull.success).toBe(true);
    });

    it('the flat website key is not a user update field', () => {
        expect('website' in UserUpdateInputSchema.shape).toBe(false);
    });
});
