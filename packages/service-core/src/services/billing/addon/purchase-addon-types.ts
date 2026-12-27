import type { AddonEligibilityReason } from '@repo/billing-verticals-contract';
import { z } from 'zod';
import type { AddonFact } from '../facts/addon-fact';

/** Validated A1 purchase intention. */
export const PurchaseAddonInputSchema = z.strictObject({
    ownerId: z.uuid(),
    productId: z.uuid(),
    targetId: z.uuid().nullable(),
    /** HOS-2288: the venue event a featured event add-on is bought for (part of the identity). */
    eventId: z.uuid().nullable().default(null),
    orderRequestId: z.string().min(1).max(64),
    expectedAddonVersionId: z.uuid(),
    payerEmail: z.email().optional(),
    returnUrl: z.url(),
    reason: z.string().min(1).optional()
});

/** Input for the addon purchase service (`eventId` may be omitted: it defaults to null). */
export type PurchaseAddonInput = z.input<typeof PurchaseAddonInputSchema>;

/** The input after validation: `eventId` is always present. */
export type ParsedPurchaseAddonInput = z.output<typeof PurchaseAddonInputSchema>;

/** Closed refusal reasons mapped exhaustively by the API. */
export const PURCHASE_ADDON_REFUSAL_REASONS = [
    'PRODUCT_NOT_FOUND',
    'TARGET_NOT_FOUND',
    'NO_VALID_TITLE',
    'NOT_ELIGIBLE',
    'ADDON_VERSION_NOT_CURRENT',
    'ALREADY_ACTIVE',
    'FREE_UNDER_GRANT',
    'ORDER_REQUEST_REUSED',
    'ORDER_REQUEST_ABANDONED',
    'EVENT_ALREADY_FEATURED',
    'AGREEMENT_ADDONS_NOT_AVAILABLE'
] as const;

/** One closed A1 refusal reason. */
export type PurchaseAddonRefusalReason = (typeof PURCHASE_ADDON_REFUSAL_REASONS)[number];

/**
 * HOS-2518: the `ServiceError` reason (`SERVICE_UNAVAILABLE`) A1 throws when it collided on the
 * purchase identity and no purchase took the identity within the wait. Nothing was created, so
 * the owner retries with the same order id; the API answers it with its own localized copy.
 */
export const PURCHASE_IDENTITY_BUSY_REASON = 'PURCHASE_IDENTITY_BUSY' as const;

/** Result of A1, including conflict and replay outcomes. */
export type PurchaseAddonResult =
    | {
          readonly outcome: 'CREATED' | 'EXISTING' | 'PENDING_ELSEWHERE';
          readonly instanceId: string;
          readonly chargeKind: 'UNA_VEZ' | 'PERIODICO';
          readonly checkoutUrl?: string;
          /**
           * HOS-1883: present only on `CREATED`. Built from the product row and policy this
           * purchase held, so the route emits it without re-reading a price that could differ
           * from the one authorized. The route never puts it in its answer.
           */
          readonly startedFact?: Extract<AddonFact, { readonly kind: 'ADDON_CHECKOUT_STARTED' }>;
      }
    | {
          readonly outcome: 'REFUSED';
          readonly reason: PurchaseAddonRefusalReason;
          /** HOS-3195: why `addonEligibility` refused; present only with `NOT_ELIGIBLE`. */
          readonly eligibilityReason?: AddonEligibilityReason;
      };
