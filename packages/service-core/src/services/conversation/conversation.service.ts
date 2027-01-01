/**
 * @module conversation.service
 *
 * ConversationService — orchestrates the guest-owner messaging lifecycle.
 *
 * Responsibilities:
 * - Initiation for anonymous guests (email-verification flow)
 * - Initiation for authenticated guests (direct PENDING_OWNER creation)
 * - Thread retrieval with cursor-based pagination and read-receipt updates
 * - Inbox listing for guests and owners
 * - Lifecycle status transitions (state machine)
 * - Archive toggling
 * - Soft-delete cascade (conversation + messages + tokens + schedules)
 * - Accommodation-close cascade for when an accommodation is soft-deleted
 * - Unread count aggregation
 * - JWT-signed email verification (24h TTL)
 *
 * @see {@link AccessTokenService}
 * @see {@link NotificationScheduleService}
 * @see {@link conversation.permissions}
 */

import type {
    DrizzleClient,
    InsertConversation,
    SelectConversation,
    SelectMessage
} from '@repo/db';
import {
    AccommodationModel,
    and,
    ConversationModel,
    conversationListingColumns,
    conversationOwnerScope,
    conversations,
    eq,
    findOwnedConversationById,
    getDb,
    isNotNull,
    isNull,
    MessageModel,
    messages,
    notInArray,
    readConversationListing,
    readOwnedListingConversation
} from '@repo/db';
import type {
    ConversationRequestedUnit,
    HostConversationResponseRate,
    RequestedUnitInput
} from '@repo/schemas';
import {
    ConversationListingFields,
    ConversationStatusEnum,
    ConversationVerticalSchema,
    conversationListingRef,
    InquiryBookingFieldsShape,
    MessageSenderTypeEnum,
    NotificationRecipientSideEnum,
    PermissionEnum,
    refineInquiryDates,
    ServiceErrorCode
} from '@repo/schemas';
import { getLocalDayWindow } from '@repo/utils';
import { readListingAccessFacts, resolveResourceStep } from '@repo/verticals';
import type { AnyColumn, GetColumnData } from 'drizzle-orm';
import { gt, inArray, ne, or } from 'drizzle-orm';
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { entityNotFoundError } from '../../utils/not-found.js';
import { createSystemActor } from '../../utils/system-actor.js';
import { withServiceTransaction } from '../../utils/transaction.js';
import { AccessTokenService } from './access-token.service.js';
import {
    checkCanDelete,
    checkCanUpdateStatus,
    checkCanViewConversation
} from './conversation.permissions.js';
import { deliverToVerifiedConversation } from './deliver-to-verified-conversation.js';
import { computeInquiryPayloadHash, inquiryHashesMatch } from './inquiry-payload-hash.js';
import {
    conversationGoneError,
    listingGoneError,
    lockLiveConversation,
    lockLiveListing
} from './lock-live-conversation.js';
import { MessageService } from './message.service.js';
import { NotificationScheduleService } from './notification-schedule.service.js';
import { resolveRequestedUnits } from './requested-units.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Default page size for thread loading (matches spec AC-002-04 / AC-003-03). */
const DEFAULT_THREAD_LIMIT = 50;

/** Hard cap on messages per thread page. */
const MAX_THREAD_LIMIT = 100;

/** Default page size for inbox lists. */
const DEFAULT_INBOX_PAGE_SIZE = 20;

/**
 * State machine: maps each status to the set of statuses it may transition to.
 *
 * Source of truth: `conversation-status.enum.ts` JSDoc and AC-003-05 through AC-003-08.
 */
const ALLOWED_TRANSITIONS: Readonly<
    Record<ConversationStatusEnum, readonly ConversationStatusEnum[]>
> = {
    [ConversationStatusEnum.PENDING_VERIFICATION]: [
        ConversationStatusEnum.PENDING_OWNER,
        ConversationStatusEnum.BLOCKED
    ],
    [ConversationStatusEnum.PENDING_OWNER]: [
        ConversationStatusEnum.OPEN,
        ConversationStatusEnum.CLOSED,
        ConversationStatusEnum.BLOCKED
    ],
    [ConversationStatusEnum.OPEN]: [
        ConversationStatusEnum.PENDING_GUEST,
        ConversationStatusEnum.PENDING_OWNER,
        ConversationStatusEnum.CLOSED,
        ConversationStatusEnum.BLOCKED
    ],
    [ConversationStatusEnum.PENDING_GUEST]: [
        ConversationStatusEnum.OPEN,
        ConversationStatusEnum.PENDING_OWNER,
        ConversationStatusEnum.CLOSED,
        ConversationStatusEnum.BLOCKED
    ],
    [ConversationStatusEnum.CLOSED]: [
        ConversationStatusEnum.OPEN,
        ConversationStatusEnum.PENDING_OWNER,
        ConversationStatusEnum.BLOCKED
    ],
    [ConversationStatusEnum.BLOCKED]: []
};

/**
 * Equality that treats an absent value as `IS NULL` (HOS-2568: the claim that delivers an
 * inquiry compares nullable columns against the payload the link was hashed from).
 */
function nullableEq<TColumn extends AnyColumn>(
    column: TColumn,
    value: GetColumnData<TColumn, 'raw'> | null | undefined
) {
    return value === null || value === undefined ? isNull(column) : eq(column, value);
}

/** Id of the listing when it has unit groups (a complex or a hotel), otherwise `null`. */
function unitListingIdOf(
    listing: NonNullable<Awaited<ReturnType<typeof readConversationListing>>>
): string | null {
    return 'family' in listing && listing.family !== undefined && listing.family !== 'SINGLE'
        ? listing.id
        : null;
}

// ---------------------------------------------------------------------------
// Input schemas (Zod — internal only)
// ---------------------------------------------------------------------------

/**
 * Drops NUL characters before validation: Postgres `text` rejects them, which would turn a
 * hostile or garbled submission into a 500. Applied to every free-text field of the
 * anonymous inquiry, so the stored text and the hash bound to the link agree.
 */
const withoutNul = (schema: z.ZodString) =>
    z
        .string()
        .transform((value) => value.replaceAll('\u0000', ''))
        .pipe(schema);

const InitiateAnonymousInputSchema = z
    .object({
        ...ConversationListingFields,
        guestName: withoutNul(z.string().min(1).max(100)),
        guestEmail: z.string().email().max(255),
        guestPhone: withoutNul(z.string().max(50)).optional(),
        message: withoutNul(z.string().min(1).max(5000)),
        locale: z.string().max(10).optional(),
        ...InquiryBookingFieldsShape
    })
    .refine(refineInquiryDates, { message: 'checkOut must be after checkIn', path: ['checkOut'] });

const InitiateAuthenticatedInputSchema = z
    .object({
        ...ConversationListingFields,
        message: z.string().min(1).max(5000),
        locale: z.string().max(10).optional(),
        urlLang: z.string().max(10).optional(),
        ...InquiryBookingFieldsShape
    })
    .refine(refineInquiryDates, { message: 'checkOut must be after checkIn', path: ['checkOut'] });

const GetThreadInputSchema = z.object({
    conversationId: z.string().uuid(),
    actorSide: z.enum(['GUEST', 'OWNER']),
    cursor: z.date().optional(),
    limit: z.number().int().min(1).max(MAX_THREAD_LIMIT).optional(),
    markAsRead: z.boolean().optional()
});

const ListForGuestInputSchema = z.object({
    userId: z.string().uuid(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(DEFAULT_INBOX_PAGE_SIZE),
    archivedByGuest: z.boolean().optional(),
    accommodationId: z.string().uuid().optional()
});

const ListForOwnerInputSchema = z.object({
    userId: z.string().uuid(),
    accommodationIds: z.array(z.string().uuid()),
    listingScope: z.enum(['own', 'all']).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(DEFAULT_INBOX_PAGE_SIZE),
    status: z.string().optional(),
    search: z.string().optional(),
    searchGuestEmails: z.boolean().optional(),
    guestUserId: z.string().uuid().optional(),
    accommodationId: z.string().uuid().optional()
});

const UpdateStatusInputSchema = z.object({
    conversationId: z.string().uuid(),
    status: z.nativeEnum(ConversationStatusEnum),
    blockReason: z.string().min(1).max(1000).optional()
});

const ArchiveInputSchema = z.object({
    conversationId: z.string().uuid(),
    side: z.enum(['GUEST', 'OWNER']),
    archived: z.boolean(),
    guestUserId: z.string().uuid().optional()
});

const SoftDeleteInputSchema = z.object({
    conversationId: z.string().uuid()
});

const GetUnreadCountInputSchema = z.object({
    actorId: z.string().uuid(),
    actorSide: z.enum(['GUEST', 'OWNER']),
    allVerticals: z.boolean().optional(),
    /**
     * HOS-4518: count every owner-side unread conversation of the platform,
     * with no ownership scope. Only for staff that can see every conversation.
     */
    allConversations: z.boolean().optional(),
    accommodationIds: z.array(z.string().uuid()).optional()
});

const VerifyEmailTokenInputSchema = z.object({
    verificationToken: z.string().min(1)
});

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

/**
 * Result returned by `initiateAnonymous`.
 *
 * - `'pending_verification'` — new conversation created, verification email sent.
 * - `'resent'` — unverified duplicate found; email re-sent, no new row.
 * - `'conflict'` — verified duplicate already exists; a ServiceError is thrown.
 */
export interface InitiateAnonymousResult {
    readonly status: 'pending_verification' | 'resent';
    readonly conversationId: string;
}

/**
 * Result returned by `initiateAuthenticated`.
 *
 * `messageId` is always present: for new conversations it is the id of the
 * opening message inserted inside the creation transaction; for existing
 * conversations it is the id of the newly appended message.
 */
export interface InitiateAuthenticatedResult {
    readonly conversationId: string;
    readonly isNew: boolean;
    /** UUID of the message created or appended during this initiation. */
    readonly messageId: string;
}

/**
 * Thread page returned by `getThread`.
 */
export interface ConversationThreadResult {
    readonly conversation: SelectConversation;
    readonly messages: readonly SelectMessage[];
    readonly hasMore: boolean;
}

/**
 * Paginated list result for inbox endpoints.
 */
export interface ConversationListResult {
    readonly items: readonly SelectConversation[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
}

/**
 * Result returned by `verifyEmailToken`.
 */
export interface VerifyEmailTokenResult {
    readonly conversationId: string;
    readonly rawToken: string;
}

// ---------------------------------------------------------------------------
// Service configuration
// ---------------------------------------------------------------------------

/**
 * Payload passed to a `ConversationMailer` when the service needs to dispatch
 * a verification email. The implementation lives in the host app
 * (e.g. `apps/api`) so that React + email-template imports stay out of
 * `@repo/service-core` (this package is backend-pure: no JSX, no React).
 */
export interface VerificationEmailPayload {
    readonly conversationId: string;
    readonly recipientEmail: string;
    readonly verificationUrl: string;
    readonly guestName: string;
    readonly accommodationName: string;
    readonly locale: 'es' | 'en' | 'pt';
    /**
     * The inquiry text this link will deliver once confirmed (HOS-2568). The recipient
     * address is unverified, so the mailer must NOT render it in full: show a short
     * neutralized excerpt only.
     */
    readonly message?: string;
    /** Phone the guest declared; the mailer renders it masked. */
    readonly guestPhone?: string | null;
    /** Declared dates and guests, shown in the email so the person sees what they confirm. */
    readonly checkIn?: string | null;
    readonly checkOut?: string | null;
    readonly guests?: number | null;
    /** Units asked about in a complex or hotel (HOS-55), with the names copied from it. */
    readonly requestedUnits?: readonly ConversationRequestedUnit[] | null;
}

/**
 * Payload passed to a `ConversationMailer` when the service needs to dispatch
 * a magic-link access email to an anonymous guest who already verified their
 * email and is requesting a new access link (AC-004-04).
 */
export interface AccessLinkEmailPayload {
    readonly conversationId: string;
    readonly recipientEmail: string;
    /** Full URL to the guest messages thread (includes the raw access token). */
    readonly accessUrl: string;
    readonly guestName: string;
    readonly accommodationName: string;
    readonly locale: 'es' | 'en' | 'pt';
}

/**
 * Mailer interface injected into `ConversationService`.
 *
 * `service-core` only knows how to build the verification payload (sign JWT,
 * compute URL). The actual `sendEmail` call (which renders a React template)
 * lives in the host app and conforms to this interface. Pass `undefined` in
 * tests or local dev to skip email dispatch with a logger warning.
 */
export interface ConversationMailer {
    sendVerificationEmail(payload: VerificationEmailPayload): Promise<void>;
    /**
     * Sends a magic-link access email to an anonymous guest who requests
     * re-access to an existing verified conversation (AC-004-04).
     */
    sendAccessLinkEmail(payload: AccessLinkEmailPayload): Promise<void>;
}

/**
 * Injectable runtime dependencies for `ConversationService`.
 *
 * These values come from the host application's environment (e.g. the API's
 * `env` module) and are passed here to avoid coupling `@repo/service-core` to
 * any specific app's configuration layer.
 */
export interface ConversationServiceDeps {
    /** JWT secret for signing/verifying email-verification tokens (min 32 chars). */
    readonly authSecret: string;
    /** Base URL for the web app (e.g. `https://hospeda.com.ar`). */
    readonly siteUrl: string;
    /**
     * Public base URL of the API (e.g. `https://api.hospeda.com.ar`, the API's
     * `HOSPEDA_API_URL`). Required by anything that mails a link that lands on an API route,
     * namely the anonymous verification link (HOS-2568); the web origin does not serve
     * `/api/v1`. Optional so the many call sites that never mail such links stay unchanged.
     */
    readonly apiUrl?: string;
    /** Email dispatcher. When absent, email sending is skipped with a warning. */
    readonly mailer?: ConversationMailer;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

/**
 * ConversationService orchestrates the guest-owner messaging lifecycle.
 *
 * Extends `BaseService` (NOT `BaseCrudService`) because this feature exposes
 * only bespoke business methods — there is no generic CRUD surface.
 *
 * All dependency injection is via constructor to support unit testing without
 * hitting the real database or email provider.
 *
 * @example
 * ```ts
 * const svc = new ConversationService(
 *   { logger },
 *   {
 *     authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
 *     siteUrl: env.HOSPEDA_SITE_URL,
 *     resendApiKey: env.HOSPEDA_EMAIL_API_KEY,
 *   }
 * );
 * const result = await svc.initiateAnonymous(actor, { accommodationId, guestName, guestEmail, message });
 * ```
 */
export class ConversationService extends BaseService {
    static readonly ENTITY_NAME = 'conversation';

    protected override readonly entityName = ConversationService.ENTITY_NAME;

    private readonly conversationModel: ConversationModel;
    private readonly messageModel: MessageModel;
    private readonly accommodationModel: AccommodationModel;
    private readonly accessTokenService: AccessTokenService;
    private readonly notificationScheduleService: NotificationScheduleService;
    private readonly messageService: MessageService;
    private readonly deps: ConversationServiceDeps;

    /**
     * Creates a new ConversationService instance.
     *
     * @param config - Service configuration (logger, etc.).
     * @param deps - Injectable runtime dependencies (authSecret, siteUrl, resendApiKey).
     * @param conversationModel - Optional ConversationModel for DI / testing.
     * @param messageModel - Optional MessageModel for DI / testing.
     * @param accommodationModel - Optional AccommodationModel for DI / testing.
     * @param accessTokenService - Optional AccessTokenService for DI / testing.
     * @param notificationScheduleService - Optional NotificationScheduleService for DI / testing.
     * @param messageService - Optional MessageService for DI / testing.
     */
    constructor(
        config: ServiceConfig,
        deps: ConversationServiceDeps,
        conversationModel?: ConversationModel,
        messageModel?: MessageModel,
        accommodationModel?: AccommodationModel,
        accessTokenService?: AccessTokenService,
        notificationScheduleService?: NotificationScheduleService,
        messageService?: MessageService
    ) {
        super(config, ConversationService.ENTITY_NAME);
        this.deps = deps;
        this.conversationModel = conversationModel ?? new ConversationModel();
        this.messageModel = messageModel ?? new MessageModel();
        this.accommodationModel = accommodationModel ?? new AccommodationModel();
        this.accessTokenService = accessTokenService ?? new AccessTokenService(config);
        this.notificationScheduleService =
            notificationScheduleService ?? new NotificationScheduleService(config);
        this.messageService = messageService ?? new MessageService(config);
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /**
     * Returns the JWT signing secret derived from the injected `authSecret`.
     */
    private _getJwtSecret(): Uint8Array {
        return new TextEncoder().encode(this.deps.authSecret);
    }

    /**
     * Builds a minimal internal system actor with all conversation permissions.
     *
     * Used only for cascaded calls to `AccessTokenService` and
     * `NotificationScheduleService` that require an actor parameter.
     * This actor is never exposed to external callers.
     */
    private _buildSystemActor(): Actor {
        return createSystemActor({
            jobId: 'conversation.service',
            permissions: [
                PermissionEnum.CONVERSATION_VIEW_OWN,
                PermissionEnum.CONVERSATION_VIEW_ANY,
                PermissionEnum.CONVERSATION_VIEW_ALL,
                PermissionEnum.CONVERSATION_REPLY_OWN,
                PermissionEnum.CONVERSATION_REPLY_ANY,
                PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN,
                PermissionEnum.CONVERSATION_UPDATE_STATUS_ANY,
                PermissionEnum.CONVERSATION_BLOCK_OWN,
                PermissionEnum.CONVERSATION_BLOCK_ANY,
                PermissionEnum.CONVERSATION_DELETE_ANY
            ]
        });
    }

    // -------------------------------------------------------------------------
    // Public API — initiation
    // -------------------------------------------------------------------------

    /**
     * Initiates a conversation from an anonymous (non-authenticated) guest.
     *
     * Three possible outcomes:
     * - Returns `'pending_verification'` — new conversation created, email sent.
     * - Returns `'resent'` — unverified duplicate found; email re-sent, no new row.
     * - Throws `ServiceError(CONFLICT, ..., 'CONVERSATION_DUPLICATE')` — verified duplicate.
     *
     * @param actor - Caller actor (system or public endpoint handler).
     * @param input - Guest identification and initial message.
     * @param ctx - Optional service context for transaction propagation.
     * @returns ServiceOutput wrapping `{ status, conversationId }`.
     *
     * @example
     * ```ts
     * const result = await svc.initiateAnonymous(actor, {
     *   accommodationId, guestName, guestEmail, message
     * });
     * ```
     */
    public async initiateAnonymous(
        actor: Actor,
        input: {
            accommodationId?: string | null;
            venueId?: string | null;
            experienceId?: string | null;
            guestName: string;
            guestEmail: string;
            guestPhone?: string;
            message: string;
            locale?: string;
            checkIn?: string;
            checkOut?: string;
            guests?: number;
            requestedUnits?: RequestedUnitInput[];
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<InitiateAnonymousResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'initiateAnonymous',
            input: { actor, ...input },
            schema: InitiateAnonymousInputSchema,
            ctx,
            execute: async (validated) => {
                const normalizedEmail = validated.guestEmail.toLowerCase();
                const locale = validated.locale ?? 'es';

                const ref = conversationListingRef(validated);
                if (!ref)
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'Exactly one listing ID is required'
                    );
                const accommodation = await readConversationListing(
                    validated,
                    ctx?.tx,
                    this.accommodationModel
                );
                if (
                    !accommodation ||
                    accommodation.deletedAt !== null ||
                    !resolveResourceStep({
                        actorId: actor.id,
                        facts: readListingAccessFacts({ entity: accommodation }),
                        operation: 'WRITE_ABOUT_LISTING'
                    }).allowed
                ) {
                    throw listingGoneError();
                }

                const requestedUnits = await resolveRequestedUnits({
                    requestedUnits: validated.requestedUnits,
                    unitListingId: unitListingIdOf(accommodation),
                    tx: ctx?.tx
                });

                // 1. Verified duplicate check — returns ServiceError(CONFLICT)
                const verifiedDuplicate =
                    await this.conversationModel.findByAnonymousEmailAndAccommodationId(
                        normalizedEmail,
                        ref.id,
                        ctx?.tx,
                        ref.vertical
                    );
                if (verifiedDuplicate) {
                    throw new ServiceError(
                        ServiceErrorCode.ALREADY_EXISTS,
                        'A verified conversation already exists for this email and accommodation',
                        undefined,
                        'CONVERSATION_DUPLICATE'
                    );
                }

                const db = getDb();

                // 2. Unverified duplicate — re-send email, no new row
                const [pendingRow] = await db
                    .select()
                    .from(conversations)
                    .where(
                        and(
                            eq(conversations.anonymousEmail, normalizedEmail),
                            eq(conversationListingColumns[ref.vertical], ref.id),
                            eq(conversations.status, 'PENDING_VERIFICATION' as const),
                            isNull(conversations.deletedAt)
                        )
                    )
                    .limit(1);

                if (pendingRow) {
                    // HOS-2568 (supersedes the HOS-2534 first-wins rule): last submission wins. Each submit replaces the held payload
                    // and sends a link bound to THAT payload (hash in the JWT), so a link
                    // can only ever deliver the payload it was issued for. First-wins would
                    // let a stranger park text under someone else's email and have it
                    // delivered when the real owner of the email verifies. The booking
                    // fields (dates, guests, units) ride in the same payload and the same hash.
                    await db
                        .update(conversations)
                        .set({
                            pendingMessage: validated.message,
                            anonymousName: validated.guestName,
                            anonymousPhone: validated.guestPhone ?? null,
                            checkIn: validated.checkIn ?? null,
                            checkOut: validated.checkOut ?? null,
                            guests: validated.guests ?? null,
                            requestedUnits,
                            updatedAt: new Date()
                        })
                        .where(
                            and(
                                eq(conversations.id, pendingRow.id),
                                eq(conversations.status, 'PENDING_VERIFICATION' as const)
                            )
                        );
                    await this.sendVerificationEmail(
                        pendingRow.id,
                        normalizedEmail,
                        validated.guestName,
                        accommodation.name,
                        locale as 'es' | 'en' | 'pt',
                        {
                            message: validated.message,
                            guestPhone: validated.guestPhone,
                            checkIn: validated.checkIn,
                            checkOut: validated.checkOut,
                            guests: validated.guests,
                            requestedUnits
                        }
                    );
                    return { status: 'resent', conversationId: pendingRow.id };
                }

                // 3. Create new PENDING_VERIFICATION conversation
                // A merge of listings (HOS-55) may be retiring this one: wait for it, and leave
                // neither a row in a retired listing nor an email about it.
                const [newConversation] = await withServiceTransaction(async ({ tx }) => {
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    await lockLiveListing({ model: this.conversationModel, ref, tx: tx! });
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    return tx!
                        .insert(conversations)
                        .values({
                            accommodationId: validated.accommodationId,
                            venueId: validated.venueId,
                            experienceId: validated.experienceId,
                            anonymousName: validated.guestName,
                            anonymousEmail: normalizedEmail,
                            anonymousPhone: validated.guestPhone,
                            anonymousEmailVerified: false,
                            // HOS-2568: held here until the email is verified; replaced by
                            // the `resent` path (last submission wins, link bound by hash).
                            pendingMessage: validated.message,
                            status: 'PENDING_VERIFICATION' as const,
                            locale,
                            checkIn: validated.checkIn,
                            checkOut: validated.checkOut,
                            guests: validated.guests,
                            requestedUnits
                        } satisfies InsertConversation)
                        .returning();
                });

                if (!newConversation) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Failed to create conversation'
                    );
                }

                await this.sendVerificationEmail(
                    newConversation.id,
                    normalizedEmail,
                    validated.guestName,
                    accommodation.name,
                    locale as 'es' | 'en' | 'pt',
                    {
                        message: validated.message,
                        guestPhone: validated.guestPhone,
                        checkIn: validated.checkIn,
                        checkOut: validated.checkOut,
                        guests: validated.guests,
                        requestedUnits
                    }
                );

                return {
                    status: 'pending_verification',
                    conversationId: newConversation.id
                };
            }
        });
    }

    /**
     * Initiates or resumes a conversation from an authenticated guest.
     *
     * - When no conversation exists for `(userId, accommodationId)`: creates a new
     *   `PENDING_OWNER` conversation, inserts the opening message, and schedules
     *   the owner notification. Returns `isNew = true`.
     * - When a conversation already exists: returns `isNew = false`. The route
     *   layer appends further messages via `MessageService`.
     *
     * Locale resolution order: `body.locale → urlLang → 'es'`.
     *
     * @param actor - Authenticated actor.
     * @param input - `{ accommodationId, message, locale?, urlLang? }`.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `{ conversationId, isNew }`.
     *
     * @example
     * ```ts
     * const result = await svc.initiateAuthenticated(actor, { accommodationId, message });
     * ```
     */
    public async initiateAuthenticated(
        actor: Actor,
        input: {
            accommodationId?: string | null;
            venueId?: string | null;
            experienceId?: string | null;
            message: string;
            locale?: string;
            urlLang?: string;
            checkIn?: string;
            checkOut?: string;
            guests?: number;
            requestedUnits?: RequestedUnitInput[];
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<InitiateAuthenticatedResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'initiateAuthenticated',
            input: { actor, ...input },
            schema: InitiateAuthenticatedInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                const ref = conversationListingRef(validated);
                if (!ref)
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'Exactly one listing ID is required'
                    );
                const accommodation = await readConversationListing(
                    validated,
                    ctx?.tx,
                    this.accommodationModel
                );
                if (
                    !accommodation ||
                    accommodation.deletedAt !== null ||
                    !resolveResourceStep({
                        actorId: validatedActor.id,
                        facts: readListingAccessFacts({ entity: accommodation }),
                        operation: 'WRITE_ABOUT_LISTING'
                    }).allowed
                ) {
                    throw listingGoneError();
                }

                // Checked before the thread is touched: a foreign group refuses the inquiry
                // whether it opens a conversation or resumes one.
                const requestedUnits = await resolveRequestedUnits({
                    requestedUnits: validated.requestedUnits,
                    unitListingId: unitListingIdOf(accommodation),
                    tx: ctx?.tx
                });

                // Resume existing conversation — append the new message. The dates, guests and
                // units stay those of the inquiry that opened it.
                const existing = await this.conversationModel.findByUserIdAndAccommodationId(
                    validatedActor.id,
                    ref.id,
                    ctx?.tx,
                    ref.vertical
                );
                const resume = async (openId: string) => {
                    const systemActor = this._buildSystemActor();
                    const msgResult = await this.messageService.createMessage(systemActor, {
                        conversationId: openId,
                        senderType: MessageSenderTypeEnum.GUEST,
                        body: validated.message,
                        userId: validatedActor.id
                    });
                    if (msgResult.error) {
                        throw new ServiceError(
                            msgResult.error.code,
                            msgResult.error.message,
                            msgResult.error.details
                        );
                    }
                    return {
                        // A merge may have joined it to another while the message waited.
                        conversationId: msgResult.data.conversationId ?? openId,
                        isNew: false,
                        messageId: msgResult.data.id
                    };
                };
                if (existing) return resume(existing.id);

                const locale = validated.locale ?? validated.urlLang ?? 'es';

                const { conversationId, messageId } = await withServiceTransaction(
                    async (txCtx) => {
                        // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                        const tx = txCtx.tx!;
                        // A merge of listings (HOS-55) may be bringing another inquiry of this
                        // person to this listing: wait for it, and write in that one.
                        await lockLiveListing({ model: this.conversationModel, ref, tx });
                        if (ref.vertical === 'accommodation') {
                            const arrived =
                                await this.conversationModel.findByUserIdAndAccommodationId(
                                    validatedActor.id,
                                    ref.id,
                                    tx,
                                    ref.vertical
                                );
                            if (arrived) return { conversationId: arrived.id, messageId: null };
                        }
                        // Create conversation
                        const [newConversation] = await tx
                            .insert(conversations)
                            .values({
                                accommodationId: validated.accommodationId,
                                venueId: validated.venueId,
                                experienceId: validated.experienceId,
                                userId: validatedActor.id,
                                status: 'PENDING_OWNER' as const,
                                locale,
                                checkIn: validated.checkIn,
                                checkOut: validated.checkOut,
                                guests: validated.guests,
                                requestedUnits,
                                createdById: validatedActor.id,
                                updatedById: validatedActor.id
                            } satisfies InsertConversation)
                            .returning();

                        if (!newConversation) {
                            throw new ServiceError(
                                ServiceErrorCode.INTERNAL_ERROR,
                                'Failed to create conversation'
                            );
                        }

                        const now = new Date();

                        // Insert opening message and capture its id
                        // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                        const [insertedMessage] = await txCtx
                            .tx!.insert(messages)
                            .values({
                                conversationId: newConversation.id,
                                senderType: 'GUEST' as const,
                                userId: validatedActor.id,
                                body: validated.message,
                                status: 'VISIBLE' as const,
                                createdById: validatedActor.id,
                                updatedById: validatedActor.id
                            })
                            .returning();

                        if (!insertedMessage) {
                            throw new ServiceError(
                                ServiceErrorCode.INTERNAL_ERROR,
                                'Failed to create opening message'
                            );
                        }

                        // Update conversation activity counters
                        // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                        await txCtx
                            .tx!.update(conversations)
                            .set({
                                lastActivityAt: now,
                                lastGuestMessageAt: now,
                                firstGuestMessageAt: now,
                                guestMessageCount: 1
                            })
                            .where(eq(conversations.id, newConversation.id));

                        // Schedule owner notification
                        const systemActor = this._buildSystemActor();
                        await this.notificationScheduleService.upsertForMessage(
                            systemActor,
                            {
                                conversationId: newConversation.id,
                                recipientSide: NotificationRecipientSideEnum.OWNER
                            },
                            txCtx
                        );

                        return {
                            conversationId: newConversation.id,
                            messageId: insertedMessage.id
                        };
                    }
                );

                if (messageId === null) return resume(conversationId);
                return { conversationId, isNew: true, messageId };
            }
        });
    }

    // -------------------------------------------------------------------------
    // Public API — thread
    // -------------------------------------------------------------------------

    /**
     * Loads a conversation thread with cursor-based pagination.
     *
     * Fetches `limit + 1` messages to determine `hasMore`. Unless
     * `markAsRead` is `false`, updates the actor-side `lastReadAt` timestamp and
     * cancels the pending notification schedule for the actor's recipient side.
     *
     * @param actor - Actor requesting the thread.
     * @param input - `{ conversationId, actorSide, cursor?, limit?, markAsRead? }`.
     *   `markAsRead` defaults to `true`; pass `false` for a pure read (no
     *   read receipt, no notification cancel).
     * @param ownerAccommodationIds - IDs of accommodations owned by the actor (permission check).
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `{ conversation, messages, hasMore }`.
     *
     * @example
     * ```ts
     * const result = await svc.getThread(actor, { conversationId, actorSide: 'OWNER' }, ['acc-uuid']);
     * ```
     */
    public async getThread(
        actor: Actor,
        input: {
            conversationId: string;
            actorSide: 'GUEST' | 'OWNER';
            cursor?: Date;
            limit?: number;
            markAsRead?: boolean;
        },
        ownerAccommodationIds: readonly string[] | 'allVerticals',
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ConversationThreadResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getThread',
            input: { actor, ...input },
            schema: GetThreadInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                // A link sent before a merge of listings (HOS-55) names the inquiry it had then.
                const conversation =
                    (await this.conversationModel.findById(validated.conversationId)) ??
                    (await this.conversationModel.findMergedInto(validated.conversationId));
                if (!conversation) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Conversation not found: ${validated.conversationId}`,
                        undefined,
                        'CONVERSATION_NOT_FOUND'
                    );
                }

                if (ownerAccommodationIds === 'allVerticals') {
                    const listing = await readConversationListing(
                        conversation,
                        ctx?.tx,
                        this.accommodationModel
                    );
                    if (
                        !validatedActor.permissions.includes(
                            PermissionEnum.CONVERSATION_VIEW_OWN
                        ) ||
                        listing?.ownerId !== validatedActor.id ||
                        conversation.deletedAt ||
                        conversation.status === ConversationStatusEnum.PENDING_VERIFICATION
                    ) {
                        throw entityNotFoundError({ entityName: 'conversation' });
                    }
                } else {
                    checkCanViewConversation(validatedActor, conversation, ownerAccommodationIds);
                }

                const effectiveLimit = Math.min(
                    validated.limit ?? DEFAULT_THREAD_LIMIT,
                    MAX_THREAD_LIMIT
                );

                const loadedMessages = await this.messageModel.findByConversationId(
                    conversation.id,
                    { cursor: validated.cursor, limit: effectiveLimit + 1 }
                );

                // The model returns the most recent rows first. Keep the newest
                // `effectiveLimit` of them, then reverse to ascending order so the
                // chat renders oldest-at-top with the latest message at the bottom.
                const hasMore = loadedMessages.length > effectiveLimit;
                const recentMessages = hasMore
                    ? loadedMessages.slice(0, effectiveLimit)
                    : loadedMessages;
                const pageMessages = [...recentMessages].reverse();

                // Update read receipt and cancel notification schedule, unless the
                // caller asked for a pure read (`markAsRead: false`).
                if (validated.markAsRead !== false) {
                    await this._markRead({
                        conversationId: conversation.id,
                        side: validated.actorSide === 'GUEST' ? 'GUEST' : 'OWNER'
                    });
                }

                return { conversation, messages: pageMessages, hasMore };
            }
        });
    }

    /**
     * Marks a conversation as read by its owner: stamps `lastReadAtByOwner`
     * and cancels the owner's pending notification schedule, exactly what
     * `getThread` does for the OWNER side when it is not a pure read.
     *
     * Used by channels that read a thread without marking it (`markAsRead:
     * false`) and mark it explicitly after a deliberate action, such as a
     * reply sent through the assistant (HOS-2184).
     *
     * No ownership check is performed here (same contract as
     * `findOwnedConversation`): callers must gate ownership first.
     *
     * @param actor - Actor performing the request.
     * @param input - `{ conversationId }`.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `{ conversationId }`.
     *
     * @example
     * ```ts
     * await svc.markReadByOwner(actor, { conversationId });
     * ```
     */
    public async markReadByOwner(
        actor: Actor,
        input: { readonly conversationId: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ readonly conversationId: string }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'markReadByOwner',
            input: { actor, ...input },
            schema: z.object({ conversationId: z.string().min(1) }),
            ctx,
            execute: async (validated) => {
                const isMarked = await this._markRead({
                    conversationId: validated.conversationId,
                    side: 'OWNER'
                });
                if (!isMarked) throw conversationGoneError(validated.conversationId);
                return { conversationId: validated.conversationId };
            }
        });
    }

    /**
     * Stamps the side's `lastReadAt*` column and cancels that side's pending
     * notification schedule, in one transaction. Shared by `getThread` and
     * `markReadByOwner`.
     *
     * When a merge of listings (HOS-55) joined it to another in the meantime nothing is marked:
     * the other one has messages this reader was not shown.
     *
     * @returns Whether it was marked
     */
    private async _markRead({
        conversationId,
        side
    }: {
        readonly conversationId: string;
        readonly side: 'GUEST' | 'OWNER';
    }): Promise<boolean> {
        return withServiceTransaction(async (txCtx) => {
            // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
            const live = await this.conversationModel.lockCurrent(conversationId, txCtx.tx!);
            if (live?.id !== conversationId) return false;
            const now = new Date();
            const readPatch =
                side === 'GUEST'
                    ? ({ lastReadAtByGuest: now } as Partial<SelectConversation>)
                    : ({ lastReadAtByOwner: now } as Partial<SelectConversation>);

            // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
            await txCtx
                .tx!.update(conversations)
                .set(readPatch)
                .where(eq(conversations.id, conversationId));

            const recipientSide =
                side === 'OWNER'
                    ? NotificationRecipientSideEnum.OWNER
                    : NotificationRecipientSideEnum.GUEST;

            await this.notificationScheduleService.cancelForRecipient(
                this._buildSystemActor(),
                { conversationId, recipientSide },
                // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                txCtx.tx!
            );
            return true;
        });
    }

    // -------------------------------------------------------------------------
    // Public API — inbox listing
    // -------------------------------------------------------------------------

    /**
     * Returns a paginated inbox for an authenticated guest.
     *
     * Excludes archived conversations unless `archivedByGuest = true` is set.
     *
     * @param actor - Actor performing the request.
     * @param input - `{ userId, page, pageSize, archivedByGuest? }`.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `ConversationListResult`.
     *
     * @example
     * ```ts
     * const result = await svc.listForGuest(actor, { userId: actor.id, page: 1, pageSize: 20 });
     * ```
     */
    public async listForGuest(
        actor: Actor,
        input: {
            userId: string;
            page?: number;
            pageSize?: number;
            archivedByGuest?: boolean;
            /**
             * Optional filter — when set, only return conversations attached
             * to this accommodation. Powers the "has the visitor contacted
             * the host?" check used by the accommodation detail page.
             */
            accommodationId?: string;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ConversationListResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listForGuest',
            input: { actor, ...input },
            schema: ListForGuestInputSchema,
            ctx,
            execute: async (validated) => {
                const { items, total } = await this.conversationModel.listByUserId(
                    validated.userId,
                    {
                        page: validated.page,
                        pageSize: validated.pageSize,
                        archivedByGuest: validated.archivedByGuest,
                        accommodationId: validated.accommodationId
                    }
                );
                return {
                    items,
                    total,
                    page: validated.page,
                    pageSize: validated.pageSize
                };
            }
        });
    }

    /**
     * Returns a paginated inbox for an accommodation owner.
     *
     * The scope is determined by the provided `accommodationIds`. The route layer
     * must resolve these IDs (e.g. from owner's accommodations or from admin-all
     * scope) before calling this method.
     *
     * @param actor - Actor performing the request (owner or admin).
     * `accommodationId` narrows the scope to one accommodation. It is
     * INTERSECTED with `accommodationIds`, never added to it: an id outside
     * the caller's scope yields an empty page, not another owner's data.
     *
     * @param input - `{ userId, accommodationIds, page, pageSize, status?, search?, accommodationId? }`.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `ConversationListResult`.
     *
     * @example
     * ```ts
     * const result = await svc.listForOwner(actor, { userId: actor.id, accommodationIds, page: 1, pageSize: 20 });
     * ```
     */
    public async listForOwner(
        actor: Actor,
        input: {
            userId: string;
            accommodationIds: string[];
            listingScope?: 'own' | 'all';
            page?: number;
            pageSize?: number;
            status?: string;
            search?: string;
            /**
             * Admin-only opt-in: also match `search` against the guest emails.
             * Off by default so the host inbox cannot search guests by email
             * (HOS-3951); the admin conversations route passes `true`.
             */
            searchGuestEmails?: boolean;
            /** Only the conversations of this registered guest, inside the scope. */
            guestUserId?: string;
            accommodationId?: string;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ConversationListResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listForOwner',
            input: { actor, ...input },
            schema: ListForOwnerInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                if (
                    validated.listingScope &&
                    !validatedActor.permissions.includes(
                        validated.listingScope === 'all'
                            ? PermissionEnum.CONVERSATION_VIEW_ALL
                            : PermissionEnum.CONVERSATION_VIEW_OWN
                    )
                )
                    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Insufficient permissions');
                const scopedIds =
                    validated.accommodationId === undefined
                        ? validated.accommodationIds
                        : validated.accommodationIds.filter(
                              (id) => id === validated.accommodationId
                          );
                if (!validated.listingScope && scopedIds.length === 0) {
                    return {
                        items: [],
                        total: 0,
                        page: validated.page,
                        pageSize: validated.pageSize
                    };
                }

                const { items, total } = await this.conversationModel.listByAccommodationIds(
                    validated.listingScope === 'all'
                        ? undefined
                        : validated.listingScope === 'own'
                          ? conversationOwnerScope({
                                ownerId: validatedActor.id,
                                includeDeleted: true,
                                db: ctx?.tx
                            })
                          : scopedIds,
                    {
                        page: validated.page,
                        pageSize: validated.pageSize,
                        status: validated.status,
                        search: validated.search,
                        searchGuestEmails: validated.searchGuestEmails,
                        guestUserId: validated.guestUserId
                    }
                );
                return {
                    items,
                    total,
                    page: validated.page,
                    pageSize: validated.pageSize
                };
            }
        });
    }

    /**
     * Lightweight ownership lookup: returns the conversation only when it
     * exists AND belongs to one of the actor's own accommodations.
     *
     * Deliberately free of side effects (unlike `getThread` it does not touch
     * `lastReadAtByOwner` nor cancel notifications), so routes can use it as a
     * pure authorization gate. A foreign or missing conversation yields `null`
     * so callers can answer 404 without revealing the id exists
     * (anti-enumeration). No permission check is performed here: callers
     * gate on their own permission first.
     *
     * @param actor - Actor whose accommodations define ownership (`actor.id`).
     * @param input - `{ conversationId }`.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping the owned conversation, or `null`.
     *
     * @example
     * ```ts
     * const { data } = await svc.findOwnedConversation(actor, { conversationId });
     * if (!data) return notFound();
     * ```
     */
    public async findOwnedConversation(
        actor: Actor,
        input: { readonly conversationId: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<(SelectConversation & { accommodationId: string }) | null>> {
        return this.runWithLoggingAndValidation({
            methodName: 'findOwnedConversation',
            input: { actor, ...input },
            schema: z.object({ conversationId: z.string().min(1) }),
            ctx,
            execute: async (validated, validatedActor, execCtx) => {
                const db = (execCtx?.tx as DrizzleClient | undefined) ?? getDb();
                return findOwnedConversationById({
                    db,
                    conversationId: validated.conversationId,
                    ownerId: validatedActor.id
                });
            }
        });
    }

    // -------------------------------------------------------------------------
    // Public API — lifecycle
    // -------------------------------------------------------------------------

    /** Check owner reply scope across all listings without reading messages. */
    public async findOwnedListingConversation(
        actor: Actor,
        input: { readonly conversationId: string }
    ): Promise<ServiceOutput<SelectConversation | null>> {
        return this.runWithLoggingAndValidation({
            methodName: 'findOwnedListingConversation',
            input: { actor, ...input },
            schema: z.object({ conversationId: z.string().uuid() }),
            execute: async ({ conversationId }, validatedActor) => {
                if (!validatedActor.permissions.includes(PermissionEnum.CONVERSATION_REPLY_OWN)) {
                    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Insufficient permissions');
                }
                const readOwned = (id: string) =>
                    readOwnedListingConversation({
                        conversationId: id,
                        ownerId: validatedActor.id,
                        includeDeleted: true
                    });
                let row = await readOwned(conversationId);
                if (!row) {
                    const merged = await this.conversationModel.findMergedInto(conversationId);
                    row = merged ? await readOwned(merged.id) : null;
                }
                return row?.status === ConversationStatusEnum.PENDING_VERIFICATION ? null : row;
            }
        });
    }

    /**
     * Transitions a conversation to a new status, enforcing the state machine.
     *
     * Side effects:
     * - `BLOCKED` → cancels all active notification schedules.
     * - `CLOSED` → appends a SYSTEM message to the thread (best-effort; logged
     *   but non-blocking on failure).
     *
     * @param actor - Actor performing the transition.
     * @param input - `{ conversationId, status, blockReason? }`.
     * @param ownerAccommodationIds - Accommodation IDs owned by the actor.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping the updated `SelectConversation`.
     *
     * @throws {ServiceError} CONFLICT when the state machine rejects the transition.
     *
     * @example
     * ```ts
     * await svc.updateStatus(actor, { conversationId, status: ConversationStatusEnum.CLOSED }, ['acc-uuid']);
     * ```
     */
    public async updateStatus(
        actor: Actor,
        input: {
            conversationId: string;
            status: ConversationStatusEnum;
            blockReason?: string;
        },
        ownerAccommodationIds: readonly string[],
        ctx?: ServiceContext
    ): Promise<ServiceOutput<SelectConversation>> {
        return this.runWithLoggingAndValidation({
            methodName: 'updateStatus',
            input: { actor, ...input },
            schema: UpdateStatusInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                const updated = await withServiceTransaction(async (txCtx) => {
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    const tx = txCtx.tx!;
                    // The one that has the messages now: a merge of listings may have joined it.
                    const conversation = await lockLiveConversation({
                        model: this.conversationModel,
                        id: validated.conversationId,
                        tx
                    });

                    checkCanUpdateStatus(validatedActor, conversation, ownerAccommodationIds);

                    const currentStatus = conversation.status as ConversationStatusEnum;
                    const allowed: readonly ConversationStatusEnum[] =
                        ALLOWED_TRANSITIONS[currentStatus] ?? [];

                    if (!allowed.includes(validated.status)) {
                        throw new ServiceError(
                            ServiceErrorCode.ALREADY_EXISTS,
                            `Invalid status transition: ${currentStatus} → ${validated.status}`,
                            { from: currentStatus, to: validated.status }
                        );
                    }

                    const now = new Date();

                    const patch: Record<string, unknown> = {
                        status: validated.status,
                        updatedAt: now,
                        updatedById: validatedActor.id
                    };

                    if (validated.status === ConversationStatusEnum.BLOCKED) {
                        patch.blockedAt = now;
                        patch.blockReason = validated.blockReason ?? null;
                    }

                    if (validated.status === ConversationStatusEnum.CLOSED) {
                        patch.closedAt = now;
                    }

                    const [row] = await tx
                        .update(conversations)
                        .set(patch)
                        .where(eq(conversations.id, conversation.id))
                        .returning();

                    if (!row) {
                        throw new ServiceError(
                            ServiceErrorCode.INTERNAL_ERROR,
                            'Failed to update conversation status'
                        );
                    }

                    // On BLOCKED: cancel all active notification schedules
                    if (validated.status === ConversationStatusEnum.BLOCKED) {
                        await this.notificationScheduleService.cancelAllForConversation(
                            this._buildSystemActor(),
                            { conversationId: conversation.id },
                            tx
                        );
                    }
                    return row;
                });

                // On CLOSED: append a SYSTEM message to the thread so both sides see
                // the closure event in the conversation log (AC-003-05). Best-effort:
                // a failure here logs but does not roll back the status change, since
                // the status update is the load-bearing side effect.
                if (validated.status === ConversationStatusEnum.CLOSED) {
                    try {
                        await this.messageService.createSystemMessage(this._buildSystemActor(), {
                            conversationId: updated.id,
                            body: 'Conversation closed.'
                        });
                    } catch (error) {
                        this.logger.error(
                            { conversationId: updated.id, error },
                            'Failed to append CLOSED SYSTEM message; status change preserved'
                        );
                    }
                }

                return updated;
            }
        });
    }

    /**
     * Toggles the archived state of a conversation for one side.
     *
     * Sets `archivedByGuest` or `archivedByOwner` to the given boolean.
     * The action is reversible (pass `archived: false` to un-archive).
     *
     * @param actor - Actor performing the action.
     * @param input - `{ conversationId, side, archived, guestUserId? }`. With `guestUserId`, one
     *   that is of somebody else is not found.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping the updated `SelectConversation`.
     *
     * @example
     * ```ts
     * await svc.archive(actor, { conversationId, side: 'GUEST', archived: true });
     * ```
     */
    public async archive(
        actor: Actor,
        input: {
            conversationId: string;
            side: 'GUEST' | 'OWNER';
            archived: boolean;
            guestUserId?: string;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<SelectConversation>> {
        return this.runWithLoggingAndValidation({
            methodName: 'archive',
            input: { actor, ...input },
            schema: ArchiveInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                const now = new Date();

                const field =
                    validated.side === 'GUEST'
                        ? ({ archivedByGuest: validated.archived } as Record<string, unknown>)
                        : ({ archivedByOwner: validated.archived } as Record<string, unknown>);

                const updated = await withServiceTransaction(async (txCtx) => {
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    const tx = txCtx.tx!;
                    const live = await lockLiveConversation({
                        model: this.conversationModel,
                        id: validated.conversationId,
                        tx
                    });
                    if (validated.guestUserId && live.userId !== validated.guestUserId) {
                        throw conversationGoneError(validated.conversationId);
                    }
                    const [row] = await tx
                        .update(conversations)
                        .set({ ...field, updatedAt: now, updatedById: validatedActor.id })
                        .where(and(eq(conversations.id, live.id), isNull(conversations.deletedAt)))
                        .returning();
                    return row;
                });

                if (!updated) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Conversation not found: ${validated.conversationId}`,
                        undefined,
                        'CONVERSATION_NOT_FOUND'
                    );
                }

                return updated;
            }
        });
    }

    /**
     * Soft-deletes a conversation and cascades to all related entities within a
     * single database transaction:
     *
     * 1. `conversations.deleted_at = now()`
     * 2. `messages.deleted_at = now()` (all messages in the conversation)
     * 3. Access tokens revoked via `AccessTokenService.revokeAllForConversation`
     * 4. Notification schedules cancelled via `NotificationScheduleService.cancelAllForConversation`
     *
     * Only admins with `CONVERSATION_DELETE_ANY` may call this (no self-service delete in MVP).
     *
     * @param actor - Admin actor performing the deletion.
     * @param input - `{ conversationId }`.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `void`.
     *
     * @throws {ServiceError} FORBIDDEN when the actor lacks `CONVERSATION_DELETE_ANY`.
     * @throws {ServiceError} STALE_VERSION when it got other messages in the meantime.
     *
     * @example
     * ```ts
     * await svc.softDelete(actor, { conversationId });
     * ```
     */
    public async softDelete(
        actor: Actor,
        input: { conversationId: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<void>> {
        return this.runWithLoggingAndValidation({
            methodName: 'softDelete',
            input: { actor, ...input },
            schema: SoftDeleteInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                const conversation = await this.conversationModel.findById(
                    validated.conversationId
                );
                if (!conversation) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Conversation not found: ${validated.conversationId}`,
                        undefined,
                        'CONVERSATION_NOT_FOUND'
                    );
                }

                checkCanDelete(validatedActor, conversation);
                const seen = new Set(await this.messageModel.findIds(conversation.id));

                await withServiceTransaction(async (txCtx) => {
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    const tx = txCtx.tx!;
                    const live = await lockLiveConversation({
                        model: this.conversationModel,
                        id: conversation.id,
                        tx
                    });
                    checkCanDelete(validatedActor, live);
                    // A merge of listings may have joined it to another, or others to it. That
                    // is more than what was asked to delete, so it has to be asked again.
                    const present = await this.messageModel.findIds(live.id, tx);
                    if (live.id !== conversation.id || present.some((id) => !seen.has(id))) {
                        throw new ServiceError(
                            ServiceErrorCode.STALE_VERSION,
                            'The conversation changed while it was being deleted. Try again.',
                            undefined,
                            'CONVERSATION_CHANGED'
                        );
                    }
                    const now = new Date();
                    const systemActor = this._buildSystemActor();

                    // Step 1: soft-delete the conversation
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    await txCtx
                        .tx!.update(conversations)
                        .set({ deletedAt: now, deletedById: validatedActor.id })
                        .where(eq(conversations.id, validated.conversationId));

                    // Step 2: soft-delete all messages
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    await txCtx
                        .tx!.update(messages)
                        .set({ deletedAt: now, deletedById: validatedActor.id })
                        .where(eq(messages.conversationId, validated.conversationId));

                    // Step 3: revoke all access tokens
                    await this.accessTokenService.revokeAllForConversation(
                        systemActor,
                        { conversationId: validated.conversationId },
                        // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                        txCtx.tx!
                    );

                    // Step 4: cancel all notification schedules
                    await this.notificationScheduleService.cancelAllForConversation(
                        systemActor,
                        { conversationId: validated.conversationId },
                        // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                        txCtx.tx!
                    );
                });
            }
        });
    }

    // -------------------------------------------------------------------------
    // Public API — accommodation cascade
    // -------------------------------------------------------------------------

    /**
     * Closes every still-open, non-deleted conversation of an accommodation and
     * cancels the notification schedules of the conversations it closed.
     * Called from `AccommodationService._afterSoftDelete`, inside a
     * transaction (or savepoint) that the hook provides.
     *
     * Conversations already `BLOCKED` or `CLOSED` are left untouched (HOS-1383):
     * - `BLOCKED` is terminal in `ALLOWED_TRANSITIONS`, while
     *   `CLOSED → OPEN / PENDING_OWNER` is allowed. Overwriting BLOCKED with
     *   CLOSED would let an accommodation delete + restore un-block a guest.
     * - An already-`CLOSED` row keeps its original `closedAt`.
     *
     * A schedule cancellation that returns an error is logged, not thrown: the
     * conversation itself is already closed by then.
     *
     * @param accommodationId - UUID of the accommodation being soft-deleted.
     * @param tx - Drizzle transaction client provided by the caller.
     * @returns Number of conversations this call closed.
     *
     * @example
     * ```ts
     * await withTransaction((tx) => conversationSvc.closeAllForAccommodation(accommodationId, tx));
     * ```
     */
    public async closeAllForAccommodation(
        accommodationId: string,
        tx: DrizzleClient
    ): Promise<number> {
        const now = new Date();

        const updatedRows = await tx
            .update(conversations)
            .set({ status: 'CLOSED' as const, closedAt: now, updatedAt: now })
            .where(
                and(
                    eq(conversations.accommodationId, accommodationId),
                    isNull(conversations.deletedAt),
                    notInArray(conversations.status, [
                        ConversationStatusEnum.BLOCKED,
                        ConversationStatusEnum.CLOSED
                    ])
                )
            )
            .returning({ id: conversations.id });

        const systemActor = this._buildSystemActor();

        // Only the rows this UPDATE actually closed: `returning` excludes the
        // BLOCKED / CLOSED rows the WHERE skipped.
        for (const row of updatedRows) {
            const cancelResult = await this.notificationScheduleService.cancelAllForConversation(
                systemActor,
                { conversationId: row.id },
                tx
            );
            if (cancelResult.error) {
                this.logger.warn(
                    { error: cancelResult.error, conversationId: row.id, accommodationId },
                    'closeAllForAccommodation: schedule cancellation failed'
                );
            }
        }

        return updatedRows.length;
    }

    // -------------------------------------------------------------------------
    // Public API — unread count
    // -------------------------------------------------------------------------

    /**
     * Returns the number of conversations holding a message from the OTHER side
     * that the actor has not read yet.
     *
     * A conversation is unread for a side when the other side's last message
     * exists and is newer than that side's last-read stamp (or the side never
     * read it). The actor's own messages are never unread to them.
     *
     * - Guests: conversations scoped to `actorId`; unread when
     *   `lastOwnerMessageAt` is newer than `lastReadAtByGuest`.
     * - Owners: conversations scoped to `accommodationIds`, or with
     *   `allVerticals` to every listing `actorId` owns (excluding deleted and
     *   purged listings, and `PENDING_VERIFICATION`); unread when `lastGuestMessageAt` is newer than
     *   `lastReadAtByOwner`.
     * - Staff (HOS-4518): `allConversations` drops the ownership scope and counts
     *   the owner side of every conversation, the same set the admin inbox lists
     *   with its `all` scope. The actor needs `CONVERSATION_VIEW_ALL`.
     *
     * @param actor - Actor requesting the count.
     * @param input - `{ actorId, actorSide, accommodationIds?, allVerticals?, allConversations? }`.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `{ count }`.
     *
     * @example
     * ```ts
     * const result = await svc.getUnreadCount(actor, { actorId: actor.id, actorSide: 'OWNER', accommodationIds });
     * ```
     */
    public async getUnreadCount(
        actor: Actor,
        input: {
            actorId: string;
            actorSide: 'GUEST' | 'OWNER';
            accommodationIds?: string[];
            allVerticals?: boolean;
            allConversations?: boolean;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ count: number }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getUnreadCount',
            input: { actor, ...input },
            schema: GetUnreadCountInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                const db = (ctx?.tx as DrizzleClient | undefined) ?? getDb();

                if (
                    validated.allConversations &&
                    !validatedActor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_ALL)
                ) {
                    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Insufficient permissions');
                }

                if (validated.actorSide === 'GUEST') {
                    const rows = await db
                        .select({ id: conversations.id })
                        .from(conversations)
                        .where(
                            and(
                                eq(conversations.userId, validated.actorId),
                                isNull(conversations.deletedAt),
                                isNotNull(conversations.lastOwnerMessageAt),
                                or(
                                    isNull(conversations.lastReadAtByGuest),
                                    gt(
                                        conversations.lastOwnerMessageAt,
                                        conversations.lastReadAtByGuest
                                    )
                                )
                            )
                        );
                    return { count: rows.length };
                }

                // Owner side
                if (
                    !validated.allConversations &&
                    !validated.allVerticals &&
                    !validated.accommodationIds?.length
                ) {
                    return { count: 0 };
                }

                const rows = await db
                    .select({ id: conversations.id })
                    .from(conversations)
                    .where(
                        and(
                            validated.allConversations
                                ? undefined
                                : validated.allVerticals
                                  ? conversationOwnerScope({
                                        db,
                                        // HOS-4517: the owner is `actorId`; `actor`
                                        // may be a system actor.
                                        ownerId: validated.actorId,
                                        excludePurged: true
                                    })
                                  : inArray(
                                        conversations.accommodationId,
                                        validated.accommodationIds ?? []
                                    ),
                            isNull(conversations.deletedAt),
                            // HOS-2615: unverified anonymous inquiries are invisible to owners.
                            ne(conversations.status, 'PENDING_VERIFICATION' as const),
                            isNotNull(conversations.lastGuestMessageAt),
                            or(
                                isNull(conversations.lastReadAtByOwner),
                                gt(
                                    conversations.lastGuestMessageAt,
                                    conversations.lastReadAtByOwner
                                )
                            )
                        )
                    );
                return { count: rows.length };
            }
        });
    }

    // -------------------------------------------------------------------------
    // Public API — request access (magic-link re-delivery, AC-004-04)
    // -------------------------------------------------------------------------

    /**
     * Finds a verified anonymous conversation for the given email, generates a
     * fresh access token, and dispatches the magic-link email to the guest.
     *
     * Anti-enumeration: this method NEVER throws and NEVER returns a value that
     * would reveal whether the email was found. Both the "found" and "not found"
     * paths complete silently. Errors are logged and swallowed.
     *
     * @param email - Normalised guest email address.
     * @param locale - Locale override for the email template (default: 'es').
     *
     * @example
     * ```ts
     * await svc.requestAccessByEmail('guest@example.com');
     * // Always returns void — never throws
     * ```
     */
    public async requestAccessByEmail(email: string, locale?: string): Promise<void> {
        try {
            const normalizedEmail = email.toLowerCase().trim();
            const db = getDb();

            // Find any verified anonymous conversation for this email
            const [row] = await db
                .select()
                .from(conversations)
                .where(
                    and(
                        eq(conversations.anonymousEmail, normalizedEmail),
                        eq(conversations.anonymousEmailVerified, true),
                        isNull(conversations.deletedAt)
                    )
                )
                .limit(1);

            if (!row) {
                // Anti-enumeration: no-op, do not reveal the miss
                return;
            }

            const effectiveLocale = (locale ?? row.locale ?? 'es') as 'es' | 'en' | 'pt';

            const systemActor = this._buildSystemActor();
            const tokenResult = await this.accessTokenService.generateToken(systemActor, {
                conversationId: row.id
            });

            if (tokenResult.error || !tokenResult.data?.rawToken) {
                this.logger.warn(
                    { conversationId: row.id },
                    'requestAccessByEmail: failed to generate access token (suppressed)'
                );
                return;
            }

            const accessUrl = `${this.deps.siteUrl}/${effectiveLocale}/guest/messages/${tokenResult.data.rawToken}`;

            if (!this.deps.mailer) {
                this.logger.warn(
                    { conversationId: row.id },
                    'requestAccessByEmail: mailer not configured — skipping access link email dispatch'
                );
                return;
            }

            // Fetch accommodation name for personalisation (best-effort)
            let accommodationName = 'Alojamiento';
            try {
                const accommodation = await readConversationListing(
                    row,
                    undefined,
                    this.accommodationModel
                );
                if (accommodation?.name) {
                    accommodationName = accommodation.name;
                }
            } catch {
                // Non-fatal: proceed with default name
            }

            await this.deps.mailer.sendAccessLinkEmail({
                conversationId: row.id,
                recipientEmail: normalizedEmail,
                accessUrl,
                guestName: row.anonymousName ?? normalizedEmail,
                accommodationName,
                locale: effectiveLocale
            });
        } catch (error) {
            // Anti-enumeration: swallow all errors
            this.logger.warn(
                { error: error instanceof Error ? error.message : String(error) },
                'requestAccessByEmail: error suppressed for anti-enumeration'
            );
        }
    }

    // -------------------------------------------------------------------------
    // Public API — email verification
    // -------------------------------------------------------------------------

    /**
     * Signs a 24-hour JWT and sends the verification email to the anonymous guest.
     *
     * JWT payload: `{ conversationId, email, payloadHash? }`. Algorithm: HS256.
     * The verification URL targets the API route (the web origin has no `/api/v1`):
     * `{apiUrl}/api/v1/public/conversations/verify/{jwt}?locale={locale}`, which verifies the
     * token and redirects the guest to their thread on the web app.
     *
     * When `resendApiKey` is absent, logs a warning and returns without sending
     * (safe degradation for local development).
     *
     * @param conversationId - UUID of the conversation being verified.
     * @param guestEmail - Recipient email address.
     * @param guestName - Guest display name for personalisation.
     * @param accommodationName - Accommodation name for personalisation.
     * @param locale - Template locale.
     *
     * @example
     * ```ts
     * await svc.sendVerificationEmail(conversationId, 'guest@example.com', 'Ana', 'Posada del Sol', 'es');
     * ```
     */
    public async sendVerificationEmail(
        conversationId: string,
        guestEmail: string,
        guestName: string,
        accommodationName: string,
        locale: 'es' | 'en' | 'pt' = 'es',
        inquiry?: {
            readonly message: string;
            readonly guestPhone?: string | null;
            readonly checkIn?: string | null;
            readonly checkOut?: string | null;
            readonly guests?: number | null;
            readonly requestedUnits?: readonly ConversationRequestedUnit[] | null;
        }
    ): Promise<void> {
        const secret = this._getJwtSecret();
        // HOS-2568: bind the link to the payload it confirms.
        const payloadHash = inquiry
            ? computeInquiryPayloadHash({
                  payload: {
                      message: inquiry.message,
                      guestName,
                      guestPhone: inquiry.guestPhone,
                      checkIn: inquiry.checkIn,
                      checkOut: inquiry.checkOut,
                      guests: inquiry.guests,
                      requestedUnits: inquiry.requestedUnits
                  }
              }).hash
            : undefined;
        const jwt = await new SignJWT({
            conversationId,
            email: guestEmail,
            ...(payloadHash ? { payloadHash } : {})
        })
            .setProtectedHeader({ alg: 'HS256' })
            .setExpirationTime('24h')
            .sign(secret);

        if (!this.deps.mailer) {
            this.logger.warn(
                { conversationId },
                'ConversationMailer not configured — skipping verification email dispatch'
            );
            return;
        }

        if (!this.deps.apiUrl) {
            // A link built from the web origin 404s, so fail loudly instead of mailing it.
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'ConversationService requires deps.apiUrl to build the verification link'
            );
        }
        const verificationUrl = `${this.deps.apiUrl.replace(/\/+$/, '')}/api/v1/public/conversations/verify/${jwt}?locale=${locale}`;

        try {
            await this.deps.mailer.sendVerificationEmail({
                conversationId,
                recipientEmail: guestEmail,
                verificationUrl,
                guestName,
                accommodationName,
                locale,
                ...(inquiry
                    ? {
                          message: inquiry.message,
                          guestPhone: inquiry.guestPhone,
                          checkIn: inquiry.checkIn,
                          checkOut: inquiry.checkOut,
                          guests: inquiry.guests,
                          requestedUnits: inquiry.requestedUnits
                      }
                    : {})
            });
        } catch (error) {
            this.logger.error(
                { conversationId, error },
                'Failed to send conversation verification email'
            );
        }
    }

    /**
     * Validates a JWT email-verification token and activates the conversation.
     *
     * **Primary path** (conversation is `PENDING_VERIFICATION`):
     * 1. Transitions status to `PENDING_OWNER`.
     * 2. Sets `anonymousEmailVerified = true`.
     * 3. Generates a new access token via `AccessTokenService.generateToken`.
     * 4. Schedules the owner notification via `NotificationScheduleService.upsertForMessage`.
     *
     * **Idempotent path** (conversation already past `PENDING_VERIFICATION`):
     * Returns a fresh access token without mutating conversation state. Supports
     * "verify again" and cross-device access flows without creating duplicate records.
     *
     * @param actor - Caller actor (system-level; must hold CONVERSATION_REPLY_OWN or higher).
     * @param input - `{ verificationToken }` — raw JWT from the verification URL query param.
     * @param ctx - Optional service context.
     * @returns ServiceOutput wrapping `{ conversationId, rawToken }`.
     *
     * @throws {ServiceError} UNAUTHORIZED with reason `VERIFICATION_INVALID` on JWT failure.
     *
     * @example
     * ```ts
     * const result = await svc.verifyEmailToken(actor, { verificationToken: req.query.token });
     * if (result.data) redirect(`/guest/messages/${result.data.rawToken}`);
     * ```
     */
    public async verifyEmailToken(
        actor: Actor,
        input: { verificationToken: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<VerifyEmailTokenResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'verifyEmailToken',
            input: { actor, ...input },
            schema: VerifyEmailTokenInputSchema,
            ctx,
            execute: async (validated, validatedActor) => {
                const secret = this._getJwtSecret();
                let conversationId: string;
                let tokenPayloadHash: unknown;

                try {
                    const { payload } = await jwtVerify(validated.verificationToken, secret);
                    tokenPayloadHash = (payload as Record<string, unknown>).payloadHash;
                    const convId = (payload as Record<string, unknown>).conversationId;
                    if (typeof convId !== 'string') {
                        throw new ServiceError(
                            ServiceErrorCode.UNAUTHORIZED,
                            'Verification token missing conversationId claim',
                            undefined,
                            'VERIFICATION_TOKEN_INVALID'
                        );
                    }
                    conversationId = convId;
                } catch (err) {
                    if (err instanceof ServiceError) throw err;
                    // Distinguish expired JWT from any other JWT failure (AC-002-03 vs AC-002-04)
                    const isExpired = err instanceof joseErrors.JWTExpired;
                    throw new ServiceError(
                        ServiceErrorCode.UNAUTHORIZED,
                        isExpired
                            ? 'Email verification token has expired'
                            : 'Invalid email verification token',
                        err instanceof Error ? err.message : undefined,
                        isExpired ? 'VERIFICATION_TOKEN_EXPIRED' : 'VERIFICATION_TOKEN_INVALID'
                    );
                }

                const conversation =
                    (await this.conversationModel.findById(conversationId)) ??
                    (await this.conversationModel.findVerifiedSuccessor(conversationId));
                if (!conversation) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Conversation not found: ${conversationId}`,
                        undefined,
                        'CONVERSATION_NOT_FOUND'
                    );
                }

                // Idempotent path: already verified — return a fresh token
                if (conversation.status !== 'PENDING_VERIFICATION') {
                    const tokenResult = await this.accessTokenService.generateToken(
                        validatedActor,
                        { conversationId: conversation.id },
                        ctx
                    );
                    if (tokenResult.error) {
                        throw new ServiceError(
                            tokenResult.error.code,
                            tokenResult.error.message,
                            tokenResult.error.details
                        );
                    }
                    return { conversationId: conversation.id, rawToken: tokenResult.data.rawToken };
                }

                // HOS-2568: the link delivers only the payload it was issued for. A stored
                // payload whose hash differs from the one in the token was replaced by a
                // later submission (or the token was tampered with): stale, deliver nothing
                // and leave the status untouched. Rows without a held message (created
                // before the fix) have nothing to deliver and keep verifying as before.
                const heldMessage = conversation.pendingMessage;
                if (heldMessage) {
                    const { hash: expectedHash } = computeInquiryPayloadHash({
                        payload: {
                            message: heldMessage,
                            guestName: conversation.anonymousName ?? '',
                            guestPhone: conversation.anonymousPhone,
                            checkIn: conversation.checkIn,
                            checkOut: conversation.checkOut,
                            guests: conversation.guests,
                            requestedUnits: conversation.requestedUnits
                        }
                    });
                    if (
                        !inquiryHashesMatch({ expected: expectedHash, actual: tokenPayloadHash })
                            .matches
                    ) {
                        throw new ServiceError(
                            ServiceErrorCode.UNAUTHORIZED,
                            'Invalid email verification token',
                            undefined,
                            'VERIFICATION_TOKEN_INVALID'
                        );
                    }
                }

                // Primary path: PENDING_VERIFICATION → PENDING_OWNER
                const verified = await withServiceTransaction(async (txCtx) => {
                    const now = new Date();
                    // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
                    const tx = txCtx.tx!;

                    // A merge of listings (HOS-55) may have left here another conversation of this
                    // email, already verified. The database admits one, so the message goes there.
                    const locked = await this.conversationModel.lockForVerification(
                        conversationId,
                        tx
                    );
                    const sibling = locked?.sibling ?? null;
                    const receivingId = sibling?.id ?? conversationId;

                    // Conditional flip: only the request that actually moves the row out of
                    // PENDING_VERIFICATION may deliver the pending message, so two concurrent
                    // verifications cannot both insert it (HOS-2568).
                    const claimed = await tx
                        .update(conversations)
                        .set({
                            ...(sibling
                                ? {
                                      status: 'CLOSED' as const,
                                      closedAt: now,
                                      deletedAt: now,
                                      // The visitor who opens the link has no account.
                                      deletedById: null
                                  }
                                : { status: 'PENDING_OWNER' as const }),
                            anonymousEmailVerified: true,
                            pendingMessage: null,
                            updatedAt: now
                        })
                        .where(
                            and(
                                eq(conversations.id, conversationId),
                                eq(conversations.status, 'PENDING_VERIFICATION' as const),
                                isNull(conversations.deletedAt),
                                // The payload verified above is still the one stored: a
                                // submission landing in between must not be delivered
                                // under this link.
                                heldMessage
                                    ? and(
                                          eq(conversations.pendingMessage, heldMessage),
                                          eq(
                                              conversations.anonymousName,
                                              conversation.anonymousName ?? ''
                                          ),
                                          nullableEq(
                                              conversations.anonymousPhone,
                                              conversation.anonymousPhone
                                          ),
                                          nullableEq(conversations.checkIn, conversation.checkIn),
                                          nullableEq(conversations.checkOut, conversation.checkOut),
                                          nullableEq(conversations.guests, conversation.guests),
                                          nullableEq(
                                              conversations.requestedUnits,
                                              conversation.requestedUnits
                                          )
                                      )
                                    : isNull(conversations.pendingMessage)
                            )
                        )
                        .returning({ id: conversations.id });

                    if (claimed.length === 0) {
                        const [current] = await tx
                            .select({ status: conversations.status })
                            .from(conversations)
                            .where(eq(conversations.id, conversationId))
                            .limit(1);
                        if (current?.status === 'PENDING_VERIFICATION') {
                            throw new ServiceError(
                                ServiceErrorCode.UNAUTHORIZED,
                                'Invalid email verification token',
                                undefined,
                                'VERIFICATION_TOKEN_INVALID'
                            );
                        }
                    }

                    // HOS-2568: deliver the guest's held message as their first message, with
                    // the same counter semantics as `initiateAuthenticated` (no user id: the
                    // guest is anonymous).
                    const pendingMessage = conversation.pendingMessage;
                    if (claimed.length > 0 && sibling) {
                        await deliverToVerifiedConversation({ tx, sibling, held: conversation });
                    } else if (claimed.length > 0 && pendingMessage) {
                        await tx.insert(messages).values({
                            conversationId,
                            senderType: 'GUEST' as const,
                            userId: null,
                            body: pendingMessage,
                            status: 'VISIBLE' as const
                        });
                        await tx
                            .update(conversations)
                            .set({
                                lastActivityAt: now,
                                lastGuestMessageAt: now,
                                firstGuestMessageAt: now,
                                guestMessageCount: 1
                            })
                            .where(eq(conversations.id, conversationId));
                    }

                    const tokenResult = await this.accessTokenService.generateToken(
                        validatedActor,
                        { conversationId: receivingId },
                        txCtx
                    );
                    if (tokenResult.error) {
                        throw new ServiceError(
                            tokenResult.error.code,
                            tokenResult.error.message,
                            tokenResult.error.details
                        );
                    }

                    await this.notificationScheduleService.upsertForMessage(
                        this._buildSystemActor(),
                        {
                            conversationId: receivingId,
                            recipientSide: NotificationRecipientSideEnum.OWNER
                        },
                        txCtx
                    );

                    return { conversationId: receivingId, rawToken: tokenResult.data.rawToken };
                });

                return verified;
            }
        });
    }

    // -------------------------------------------------------------------------
    // SPEC-155 T-006: Host conversation response-rate KPIs
    // -------------------------------------------------------------------------

    /**
     * Returns aggregated conversation response-rate KPIs for the authenticated
     * host.
     *
     * Scoped strictly to the host's own conversations by resolving the actor's
     * accommodation IDs first (via `AccommodationModel.findByOwnerId`) and
     * delegating the aggregation to `ConversationModel.getResponseRateByOwnerId`.
     *
     * Permission gating: requires `CONVERSATION_VIEW_OWN` — the same permission
     * used by the host inbox (list route).  The ownerId is always derived from
     * `actor.id`; callers cannot override the scope via a query param.
     *
     * @param actor - Authenticated host performing the request.
     * @param ctx - Optional service context for transaction propagation.
     * @returns `{ responseRatePct, avgResponseTimeMinutes }`.
     * @throws {ServiceError} FORBIDDEN when actor lacks `CONVERSATION_VIEW_OWN`.
     * @throws {ServiceError} INTERNAL_ERROR on unexpected DB errors.
     */
    public async getHostResponseRate(
        actor: Actor,
        ctx?: ServiceContext,
        scope?: {
            readonly vertical?: z.infer<typeof ConversationVerticalSchema>;
            readonly listingId?: string;
        }
    ): Promise<ServiceOutput<HostConversationResponseRate>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getHostResponseRate',
            input: { actor, ...scope },
            schema: z.object({
                vertical: ConversationVerticalSchema.optional(),
                listingId: z.string().uuid().optional()
            }),
            ctx,
            execute: async (validated, validatedActor, execCtx) => {
                if (!validatedActor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_OWN)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: CONVERSATION_VIEW_OWN required for host response rate'
                    );
                }

                // Resolve the host's accommodation IDs (may be empty for a
                // brand-new host who has not yet created any accommodations).
                const ownerAccommodationIds = scope
                    ? conversationOwnerScope({
                          ...validated,
                          db: execCtx?.tx,
                          ownerId: validatedActor.id
                      })
                    : await this.accommodationModel.findIdsByOwnerId(
                          validatedActor.id,
                          execCtx?.tx
                      );

                return this.conversationModel.getResponseRateByOwnerId(
                    ownerAccommodationIds,
                    execCtx?.tx
                );
            }
        });
    }

    /**
     * Number of inquiries ONE accommodation of the authenticated host received
     * in the last `windowDays` local calendar days, today included (HOS-2184
     * `get_listing_stats`). The window starts at local midnight of the first
     * day, like the entity-view daily series, so the figure lines up with the
     * views of the same period. Soft-deleted conversations are excluded.
     *
     * Requires `CONVERSATION_VIEW_OWN`. The accommodation must be among the
     * actor's own non-deleted ones, otherwise NOT_FOUND (a foreign and a missing
     * id answer the same).
     *
     * @param actor - Authenticated host.
     * @param input - The accommodation and the window length in days (1 to 90).
     * @param ctx - Optional service context.
     * @returns `{ count }`.
     */
    public async countInquiriesForOwnAccommodation(
        actor: Actor,
        input: { readonly accommodationId: string; readonly windowDays: number },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ readonly count: number }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'countInquiriesForOwnAccommodation',
            input: { actor, ...input },
            schema: z.object({
                accommodationId: z.string().uuid(),
                windowDays: z.number().int().min(1).max(90)
            }),
            ctx,
            execute: async (validated, validatedActor, execCtx) => {
                if (!validatedActor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_OWN)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: CONVERSATION_VIEW_OWN required to count inquiries'
                    );
                }
                const ownedIds = await this.accommodationModel.findIdsByOwnerId(
                    validatedActor.id,
                    execCtx?.tx
                );
                if (!ownedIds.includes(validated.accommodationId)) {
                    throw entityNotFoundError({ entityName: 'accommodation' });
                }
                const { windowStart } = getLocalDayWindow({ windowDays: validated.windowDays });
                const count = await this.conversationModel.countCreatedSince(
                    [validated.accommodationId],
                    windowStart,
                    execCtx?.tx
                );
                return { count };
            }
        });
    }

    /**
     * Monthly inquiry counts for the authenticated host (HOST card I —
     * conversations-monthly trend). Fills missing months with zero so the
     * chart always reads as a continuous time-series.
     *
     * Permission gating: requires `CONVERSATION_VIEW_OWN` — same as the
     * response-rate KPI.
     */
    public async getHostMonthlyInquiries(
        actor: Actor,
        input: {
            readonly months?: number;
            readonly allVerticals?: boolean;
            readonly vertical?: z.infer<typeof ConversationVerticalSchema>;
            readonly listingId?: string;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ReadonlyArray<{ readonly month: string; readonly count: number }>>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getHostMonthlyInquiries',
            input: { actor, ...input },
            schema: z.object({
                months: z.number().int().min(1).max(24).optional(),
                allVerticals: z.boolean().optional(),
                vertical: ConversationVerticalSchema.optional(),
                listingId: z.string().uuid().optional()
            }),
            ctx,
            execute: async (validated, validatedActor, execCtx) => {
                if (!validatedActor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_OWN)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: CONVERSATION_VIEW_OWN required for monthly inquiries'
                    );
                }

                const months = validated.months ?? 6;
                const ownerAccommodationIds =
                    validated.allVerticals || validated.vertical
                        ? conversationOwnerScope({
                              ...validated,
                              db: execCtx?.tx,
                              ownerId: validatedActor.id
                          })
                        : await this.accommodationModel.findIdsByOwnerId(
                              validatedActor.id,
                              execCtx?.tx
                          );

                const raw = await this.conversationModel.getMonthlyInquiriesByOwnerId(
                    ownerAccommodationIds,
                    months,
                    execCtx?.tx
                );

                // Build a continuous series — months with zero conversations
                // are absent from the SQL result and must be filled here so
                // the chart never skips a bucket.
                const seriesMap = new Map<string, number>();
                for (const row of raw) seriesMap.set(row.month, row.count);

                const series: Array<{ month: string; count: number }> = [];
                const cursor = new Date();
                cursor.setUTCDate(1);
                cursor.setUTCHours(0, 0, 0, 0);
                cursor.setUTCMonth(cursor.getUTCMonth() - (months - 1));
                for (let i = 0; i < months; i++) {
                    const year = cursor.getUTCFullYear();
                    const m = String(cursor.getUTCMonth() + 1).padStart(2, '0');
                    const key = `${year}-${m}`;
                    series.push({ month: key, count: seriesMap.get(key) ?? 0 });
                    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
                }

                return series;
            }
        });
    }
}
