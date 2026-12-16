import { z } from 'zod';

/** The longest referee name a referral mail prints (`MASKED_FIRST_NAME_MAX_LENGTH` in service-core). */
const REFEREE_NAME_MAX_LENGTH = 30;

/** Words of letters joined by one space, apostrophe or hyphen. */
const MAILABLE_NAME = /^\p{L}+(?:[ '’-]\p{L}+)*$/u;

/**
 * The referee name of a referral mail (HOS-3061, HOS-3103). The producer
 * (`resolveRefereeMailName` in service-core) already masks it and falls back
 * to an anonymous wording; this second check refuses a row that would print
 * anything else (an email, a domain, digits, an emoji), so the row fails its
 * attempt instead of mailing text an anonymous visitor chose.
 */
export const ReferralRefereeNameSchema = z
    .string()
    .trim()
    .min(1)
    .refine((value) => !value.includes('@'), 'The referee is never identified by email')
    .refine(
        (value) => Array.from(value).length <= REFEREE_NAME_MAX_LENGTH && MAILABLE_NAME.test(value),
        'The referee name holds only letters, spaces, apostrophes and hyphens'
    );
