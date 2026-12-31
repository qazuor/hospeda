import { z } from 'zod';
import { StrongPasswordSchema } from '../../common/password.schema.js';
import { VerticalEnum } from '../../enums/vertical.enum.js';
import { AccountAccessEmailSchema } from './account-access.http.schema.js';

/** Days a claim link works (HOS-354 §6.7). */
export const ACCOUNT_CLAIM_TTL_DAYS = 14;
/** Days without a claim after which the customer is reminded. */
export const ACCOUNT_CLAIM_REMINDER_DAYS = 30;
/** Days without a claim after which the account and its drafts are removed. */
export const ACCOUNT_CLAIM_REMOVAL_DAYS = 60;
/** Most listings one claim can publish. */
export const ACCOUNT_CLAIM_MAX_LISTINGS = 20;

const Vertical = z.enum([VerticalEnum.ACCOMMODATION, VerticalEnum.VENUE, VerticalEnum.EXPERIENCE]);
const ListingRef = z.object({ vertical: Vertical, id: z.string().uuid() });

/** A listing prepared in an unclaimed account. */
export type AccountClaimListingRef = z.infer<typeof ListingRef>;

/** Raw claim token: 32 bytes in base64url. */
export const AccountClaimTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `POST /accounts`: the operator creates an account for a customer who asked for it. */
export const AccountCreateInputSchema = z.object({
    email: AccountAccessEmailSchema,
    name: z.string().trim().min(2).max(100),
    /** The operator declares that the customer asked for the account. */
    customerAsked: z.literal(true)
});
/** TypeScript type for {@link AccountCreateInputSchema}. */
export type AccountCreateInput = z.infer<typeof AccountCreateInputSchema>;

/** Answer to `POST /accounts`: the account and the access its creator got. */
export const AccountCreateResultSchema = z.object({
    accountId: z.string().uuid(),
    grantId: z.string().uuid()
});
/** TypeScript type for {@link AccountCreateResultSchema}. */
export type AccountCreateResult = z.infer<typeof AccountCreateResultSchema>;

/** `GET /accounts/{id}/listings`: the drafts of an unclaimed account. */
export const AccountDraftListingsSchema = z.object({
    listings: z.array(
        ListingRef.extend({
            name: z.string(),
            /** Complete enough to be published when the customer claims. */
            ready: z.boolean(),
            /** Already chosen in the last invite. */
            chosen: z.boolean()
        })
    )
});
/** TypeScript type for {@link AccountDraftListingsSchema}. */
export type AccountDraftListings = z.infer<typeof AccountDraftListingsSchema>;

/** `POST /accounts/{id}/invite`: mails the claim link and stores what it publishes. */
export const AccountInviteInputSchema = z.object({
    listings: z.array(ListingRef).max(ACCOUNT_CLAIM_MAX_LISTINGS).default([])
});
/** TypeScript type for {@link AccountInviteInputSchema}. */
export type AccountInviteInput = z.infer<typeof AccountInviteInputSchema>;

/** Answer to `POST /accounts/{id}/invite`. The link itself is only in the mail. */
export const AccountInviteResultSchema = z.object({ expiresAt: z.coerce.date() });

/** `PATCH /accounts/{id}/email`: fixes a mistyped address. */
export const AccountEmailInputSchema = z.object({ email: AccountAccessEmailSchema });
/** TypeScript type for {@link AccountEmailInputSchema}. */
export type AccountEmailInput = z.infer<typeof AccountEmailInputSchema>;

/** Answer to `PATCH /accounts/{id}/email`. */
export const AccountEmailResultSchema = z.object({ email: z.string() });

/** Body of the public endpoints that only need the token. */
export const AccountClaimTokenInputSchema = z.object({ token: AccountClaimTokenSchema });

/** `POST /public/account-claim/view`: what the customer is about to accept. */
export const AccountClaimViewSchema = z.object({
    email: z.string(),
    name: z.string().nullable(),
    expiresAt: z.coerce.date(),
    listings: z.array(
        z.object({
            vertical: Vertical,
            slug: z.string(),
            name: z.string(),
            /** Opens the preview of this listing. It gives nothing else. */
            previewToken: z.string(),
            /** Claiming leaves this draft unpublished until the proposal is answered. */
            waitsForProposal: z.boolean(),
            /** Claiming leaves this draft unpublished until the customer presses Publish. */
            needsPublishPress: z.boolean()
        })
    ),
    /** Free trials that publishing starts, with the days of the catalog. */
    trials: z.array(z.object({ vertical: Vertical, days: z.number().int().positive() })),
    /** An agreement proposal awaits an answer: no trial starts. */
    pendingAgreementResponse: z.boolean()
});
/** TypeScript type for {@link AccountClaimViewSchema}. */
export type AccountClaimView = z.infer<typeof AccountClaimViewSchema>;

/** `POST /public/account-claim`. */
export const AccountClaimInputSchema = z.object({
    token: AccountClaimTokenSchema,
    password: StrongPasswordSchema,
    acceptTerms: z.literal(true)
});
/** TypeScript type for {@link AccountClaimInputSchema}. */
export type AccountClaimInput = z.infer<typeof AccountClaimInputSchema>;

/** Answer to a claim: the account is claimed whatever happened to each listing. */
export const AccountClaimResultSchema = z.object({
    listings: z.array(
        z.object({
            vertical: Vertical,
            id: z.string().uuid(),
            slug: z.string(),
            name: z.string(),
            state: z.enum(['PUBLISHED', 'FAILED', 'PENDING']),
            /** `error.reason` or code of the refusal. */
            reason: z.string().nullable()
        })
    ),
    /** Whether the answer carries the session of the customer. */
    signedIn: z.boolean()
});
/** TypeScript type for {@link AccountClaimResultSchema}. */
export type AccountClaimResult = z.infer<typeof AccountClaimResultSchema>;

/** Answer to `POST /public/account-claim/reject`. */
export const AccountClaimRejectResultSchema = z.object({ removed: z.literal(true) });
