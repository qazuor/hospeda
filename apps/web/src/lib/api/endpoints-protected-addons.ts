/** Protected addon purchase endpoints for the account screen. */
import type {
    AddonFreeChoiceRequestSchema,
    AddonFreeChoiceResponseSchema,
    AddonOffersResponse,
    AddonPurchaseReadResponseSchema,
    AddonPurchaseRequestSchema,
    AddonPurchaseResponseSchema,
    AddonWithdrawalResponseSchema,
    OwnerRecurringAddonsResponseSchema,
    OwnerRedundantAddonsResponseSchema
} from '@repo/schemas';
import type { z } from 'zod';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/** Reads offers, starts purchases, resumes a purchase and chooses a free addon. */
export const billingAddonApi = {
    /** List this owner's live recurring addons; forward the request cookie during SSR. */
    listRecurringAddons({
        listingId,
        cookieHeader
    }: {
        readonly listingId?: string;
        readonly cookieHeader?: string;
    } = {}): Promise<ApiResult<z.infer<typeof OwnerRecurringAddonsResponseSchema>>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing/addons/instances`,
            params: { listingId },
            cookieHeader
        });
    },
    /** List this owner's live add-on packs that no longer help them (HOS-3205). */
    listRedundantAddons(): Promise<ApiResult<z.infer<typeof OwnerRedundantAddonsResponseSchema>>> {
        return apiClient.getProtected({ path: `${PROTECTED}/billing/addons/redundant` });
    },
    /** Withdraw one of this owner's live recurring addon instances. */
    withdrawAddon({
        instanceId
    }: {
        readonly instanceId: string;
    }): Promise<ApiResult<z.infer<typeof AddonWithdrawalResponseSchema>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/billing/addons/instances/${encodeURIComponent(instanceId)}/withdrawal`,
            body: {}
        });
    },
    /**
     * Read the current addon catalog with this owner's free grant options.
     * Forward the request cookie during SSR.
     * @example const result = await billingAddonApi.offers();
     */
    offers({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    } = {}): Promise<ApiResult<AddonOffersResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing/addons/offers`,
            cookieHeader
        });
    },
    /**
     * Start or replay an addon purchase.
     * @example const result = await billingAddonApi.purchase({ body });
     */
    purchase({
        body
    }: {
        readonly body: z.input<typeof AddonPurchaseRequestSchema>;
    }): Promise<ApiResult<z.infer<typeof AddonPurchaseResponseSchema>>> {
        return apiClient.postProtected({ path: `${PROTECTED}/billing/addons/purchases`, body });
    },
    /**
     * Read one of this owner's purchase requests.
     * @example const result = await billingAddonApi.readPurchase({ orderRequestId });
     */
    readPurchase({
        orderRequestId
    }: {
        readonly orderRequestId: string;
    }): Promise<ApiResult<z.infer<typeof AddonPurchaseReadResponseSchema>>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing/addons/purchases/${encodeURIComponent(orderRequestId)}`
        });
    },
    /**
     * Choose an addon under an includes-addons grant.
     * @example const result = await billingAddonApi.chooseFree({ body });
     */
    chooseFree({
        body
    }: {
        readonly body: z.input<typeof AddonFreeChoiceRequestSchema>;
    }): Promise<ApiResult<z.infer<typeof AddonFreeChoiceResponseSchema>>> {
        return apiClient.postProtected({ path: `${PROTECTED}/billing/addons/free-choices`, body });
    }
};
