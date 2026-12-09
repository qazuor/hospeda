import { z } from 'zod';
import { NewsletterSourceEnum } from '../../enums/newsletter-source.enum.js';

/** Consent copy version for each account acquisition flow. */
export const NEWSLETTER_CONSENT_VERSION = {
    profile: 'spec-113-v1',
    signup: 'hos-2940-signup-v1',
    bulk: 'hos-2940-bulk-v1'
} as const;

/** Locales available to the newsletter delivery pipeline. */
export const NewsletterAccountLocaleSchema = z.enum(['es', 'en', 'pt']).default('es');

/** Signup consent kept server-side across email verification. */
export const NewsletterSignupConsentSchema = z.object({
    newsletterOptIn: z.boolean(),
    locale: NewsletterAccountLocaleSchema,
    consent: z.object({
        ip: z.string().max(45).optional(),
        ua: z.string().optional(),
        version: z.string().min(1).max(20)
    })
});

/** Stored signup consent (not a public user field). */
export type NewsletterSignupConsent = z.output<typeof NewsletterSignupConsentSchema>;

/** Input for insert-only account subscription and refusal writes. */
export const NewsletterAccountConsentSchema = NewsletterSignupConsentSchema.omit({
    newsletterOptIn: true
}).extend({
    userId: z.string().uuid(),
    email: z.string().trim().email().max(255).toLowerCase(),
    source: z.nativeEnum(NewsletterSourceEnum)
});

/** Unparsed input for the newsletter account consent methods. */
export type NewsletterAccountConsent = z.input<typeof NewsletterAccountConsentSchema>;
