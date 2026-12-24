import { z } from 'zod';

/** Minutes a stay inside a customer's account lasts, whatever the activity (HOS-354 §6.3). */
export const ACT_AS_SESSION_MINUTES = 60;

/** Longest access a manager can give with an expiry. */
export const ACCOUNT_ACCESS_MAX_DAYS = 365;

/** Exact email of an account, as Better Auth stores it. */
export const AccountAccessEmailSchema = z.string().trim().toLowerCase().email().max(255);
const Email = AccountAccessEmailSchema;
const Reason = z.string().trim().min(5).max(500);
/** Days until the access expires; `null` keeps it until it is revoked. */
const ExpiresInDays = z.number().int().min(1).max(ACCOUNT_ACCESS_MAX_DAYS).nullable();

/** State of an access grant. */
export const AccountAccessStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'REVOKED']);
/** TypeScript type for {@link AccountAccessStatusSchema}. */
export type AccountAccessStatus = z.infer<typeof AccountAccessStatusSchema>;

/** `POST /requests`: the operator asks for one account, by its exact email. */
export const AccountAccessRequestInputSchema = z.object({ email: Email, reason: Reason });
/** TypeScript type for {@link AccountAccessRequestInputSchema}. */
export type AccountAccessRequestInput = z.infer<typeof AccountAccessRequestInputSchema>;

/** The answer to a request. It is the same whether or not the account exists. */
export const AccountAccessRequestResultSchema = z.object({ sent: z.literal(true) });

/** `POST /requests/{id}/approve`. */
export const AccountAccessApproveInputSchema = z.object({
    expiresInDays: ExpiresInDays.default(null)
});
/** TypeScript type for {@link AccountAccessApproveInputSchema}. */
export type AccountAccessApproveInput = z.infer<typeof AccountAccessApproveInputSchema>;

/** `POST /grants`: a manager gives access without a request. */
export const AccountAccessAssignInputSchema = z.object({
    operatorEmail: Email,
    accountEmail: Email,
    reason: Reason,
    expiresInDays: ExpiresInDays.default(null)
});
/** TypeScript type for {@link AccountAccessAssignInputSchema}. */
export type AccountAccessAssignInput = z.infer<typeof AccountAccessAssignInputSchema>;

/** `POST /sessions`: enter with a grant from `/mine`, or by the account's exact email. */
export const AccountAccessEnterInputSchema = z
    .object({
        grantId: z.string().uuid().optional(),
        email: Email.optional(),
        reason: Reason
    })
    .refine((input) => (input.grantId === undefined) !== (input.email === undefined), {
        message: 'zodError.accountAccess.target.exactlyOne'
    });
/** TypeScript type for {@link AccountAccessEnterInputSchema}. */
export type AccountAccessEnterInput = z.infer<typeof AccountAccessEnterInputSchema>;

/** The customer's account the session is now in. */
export const ActingAsSchema = z.object({
    /** Display name of the customer, or `null` when they have none. */
    name: z.string().nullable(),
    email: z.string(),
    expiresAt: z.coerce.date()
});
/** TypeScript type for {@link ActingAsSchema}. */
export type ActingAs = z.infer<typeof ActingAsSchema>;

/** `POST /act-as/exit`: whether the operator's own session came back. */
export const AccountAccessExitResultSchema = z.object({ restored: z.boolean() });

/** Generic acknowledgement of an access change. */
export const AccountAccessChangeResultSchema = z.object({
    id: z.string().uuid(),
    status: AccountAccessStatusSchema
});

/** One of the operator's own accesses. Nothing here tells whether a pending email exists. */
export const AccountAccessMineItemSchema = z.object({
    id: z.string().uuid(),
    email: z.string(),
    /** Only once approved. */
    name: z.string().nullable(),
    status: AccountAccessStatusSchema,
    /** Approved and not expired: the operator can enter now. */
    canEnter: z.boolean(),
    /** Set while the customer has not claimed an account created for them. */
    unclaimed: z
        .object({
            accountId: z.string().uuid(),
            /** When the live claim link was sent; `null` when there is none. */
            invitedAt: z.coerce.date().nullable()
        })
        .nullable(),
    createdAt: z.coerce.date(),
    expiresAt: z.coerce.date().nullable()
});
/** TypeScript type for {@link AccountAccessMineItemSchema}. */
export type AccountAccessMineItem = z.infer<typeof AccountAccessMineItemSchema>;

/** One access as a manager sees it. */
export const AccountAccessManagedItemSchema = z.object({
    id: z.string().uuid(),
    status: AccountAccessStatusSchema,
    origin: z.enum(['REQUESTED', 'ASSIGNED', 'CREATED']),
    reason: z.string(),
    operatorName: z.string().nullable(),
    operatorEmail: z.string(),
    accountEmail: z.string(),
    accountName: z.string().nullable(),
    /** Whether that email belongs to an account that can be entered. */
    accountExists: z.boolean(),
    /** Staff accounts can only be entered by a manager. */
    accountIsStaff: z.boolean(),
    expired: z.boolean(),
    createdAt: z.coerce.date(),
    decidedAt: z.coerce.date().nullable(),
    expiresAt: z.coerce.date().nullable()
});
/** TypeScript type for {@link AccountAccessManagedItemSchema}. */
export type AccountAccessManagedItem = z.infer<typeof AccountAccessManagedItemSchema>;

/** Query of the managers' list. */
export const AccountAccessListQuerySchema = z.object({
    status: AccountAccessStatusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

/** The parts of an account a stay can have changed, as its owner reads them. */
export const AccountAccessAreaSchema = z.enum([
    'LISTINGS',
    'PHOTOS',
    'MESSAGES',
    'REVIEWS',
    'RESERVATIONS',
    'PROMOTIONS',
    'CONTENT',
    'PROFILE',
    'OTHER'
]);
/** TypeScript type for {@link AccountAccessAreaSchema}. */
export type AccountAccessArea = z.infer<typeof AccountAccessAreaSchema>;

/** `GET /history`: who can enter my account now, and when somebody did. */
export const AccountAccessHistorySchema = z.object({
    grants: z.array(
        z.object({
            id: z.string().uuid(),
            since: z.coerce.date(),
            expiresAt: z.coerce.date().nullable()
        })
    ),
    sessions: z.array(
        z.object({
            startedAt: z.coerce.date(),
            endedAt: z.coerce.date(),
            /** What was changed; empty when the stay only looked. */
            areas: z.array(AccountAccessAreaSchema)
        })
    ),
    totalSessions: z.number().int()
});
/** TypeScript type for {@link AccountAccessHistorySchema}. */
export type AccountAccessHistory = z.infer<typeof AccountAccessHistorySchema>;
