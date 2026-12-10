import {
    NewsletterScheduleOptOutListSchema,
    NewsletterScheduleOptOutResponseSchema,
    NewsletterScheduleOptOutRevertSchema,
    NewsletterSubscriberStatusEnum
} from '@repo/schemas';
import type { ZodType } from 'zod';
import { getApiUrl } from '@/lib/env';
import type { ApiResult } from './types';

const ownPath = '/api/v1/protected/newsletter/schedule-optouts';

/** Account-facing view of a saved digest preference. */
export interface ScheduleOptOutPreference {
    readonly scheduleId: string;
    readonly publicName: string;
    readonly isSubscribed: boolean;
}

async function request<T>({
    url,
    init,
    schema
}: {
    readonly url: string;
    readonly init: RequestInit;
    readonly schema: ZodType<T>;
}): Promise<ApiResult<T>> {
    try {
        const response = await fetch(url, init);
        if (!response.ok) {
            return {
                ok: false,
                error: { status: response.status, message: 'Newsletter preference request failed' }
            };
        }
        const body: { readonly data?: unknown } = await response.json();
        return { ok: true, data: schema.parse(body?.data) };
    } catch {
        return {
            ok: false,
            error: { status: 0, message: 'Newsletter preference response unavailable or invalid' }
        };
    }
}

/** Confirm a scoped token without sending a session or referrer. */
export async function confirmScheduleOptOut({
    token
}: {
    readonly token: string;
}): Promise<ApiResult<{ readonly publicName: string }>> {
    const result = await request({
        url: `${getApiUrl().replace(/\/$/, '')}/api/v1/public/newsletter/schedule-optout`,
        init: {
            method: 'POST',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token })
        },
        schema: NewsletterScheduleOptOutResponseSchema
    });
    return result.ok ? { ok: true, data: { publicName: result.data.publicName } } : result;
}

/** List the current session's digest preferences without using a cached response. */
export async function listScheduleOptOuts({
    apiUrl,
    signal
}: {
    readonly apiUrl: string;
    readonly signal?: AbortSignal;
}): Promise<ApiResult<readonly ScheduleOptOutPreference[]>> {
    const result = await request({
        url: `${apiUrl.replace(/\/$/, '')}${ownPath}`,
        init: { credentials: 'include', cache: 'no-store', signal },
        schema: NewsletterScheduleOptOutListSchema
    });
    return result.ok
        ? {
              ok: true,
              data: result.data.map(({ scheduleId, publicName, subscriberStatus }) => ({
                  scheduleId,
                  publicName,
                  isSubscribed: subscriberStatus === NewsletterSubscriberStatusEnum.ACTIVE
              }))
          }
        : result;
}

/** Revert one digest preference belonging to the current session. */
export async function revertScheduleOptOut({
    apiUrl,
    scheduleId
}: {
    readonly apiUrl: string;
    readonly scheduleId: string;
}): Promise<ApiResult<undefined>> {
    const result = await request({
        url: `${apiUrl.replace(/\/$/, '')}${ownPath}/${encodeURIComponent(scheduleId)}`,
        init: { method: 'DELETE', credentials: 'include' },
        schema: NewsletterScheduleOptOutRevertSchema
    });
    return result.ok ? { ok: true, data: undefined } : result;
}
