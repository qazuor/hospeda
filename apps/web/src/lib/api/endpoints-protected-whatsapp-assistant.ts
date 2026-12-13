/**
 * Protected endpoints that link an owner's WhatsApp number to the Hospeda
 * assistant (HOS-2185 T-054).
 *
 * Kept beside `endpoints-protected-ai-usage.ts` instead of inside the (already
 * oversized) `endpoints-protected.ts`. Responses are parsed with the shared
 * `@repo/schemas` schemas, so a malformed answer is a typed failure instead of
 * a shape the panel could render wrongly.
 */
import {
    type WhatsAppLinkCodeResponse,
    WhatsAppLinkCodeResponseSchema,
    type WhatsAppLinkStatusResponse,
    WhatsAppLinkStatusResponseSchema
} from '@repo/schemas';
import type { ZodType } from 'zod';
import { apiClient } from './client';
import type { ApiError, ApiResult } from './types';

/**
 * Why a call failed, in the terms the panel acts on:
 *
 * - `disabled`: the assistant's feature flag is off (the API answers 404).
 * - `already-linked`: the actor already has an active link (409), so they must
 *   unlink first.
 * - `not-linked`: unlinking when there is no active link (404).
 * - `invalid-response`: the API answered 2xx with a body that does not match
 *   the shared schema.
 * - `error`: anything else (network, 401, 5xx, ...); `error.status` tells which.
 */
export type WhatsAppAssistantFailureKind =
    | 'disabled'
    | 'already-linked'
    | 'not-linked'
    | 'invalid-response'
    | 'error';

/** Failed result of a WhatsApp assistant call. */
export interface WhatsAppAssistantFailure {
    readonly ok: false;
    readonly kind: WhatsAppAssistantFailureKind;
    readonly error: ApiError;
}

/** Result of a WhatsApp assistant call: the parsed data or a typed failure. */
export type WhatsAppAssistantResult<T> =
    | { readonly ok: true; readonly data: T }
    | WhatsAppAssistantFailure;

/**
 * Turns a failed `ApiResult` into a typed failure.
 *
 * @param input.error - The client's error.
 * @param input.notFoundKind - What a 404 means for this endpoint: the flag is
 *   off for the read and the code request, but there is no link for the delete.
 */
function toFailure({
    error,
    notFoundKind
}: {
    readonly error: ApiError;
    readonly notFoundKind: 'disabled' | 'not-linked';
}): WhatsAppAssistantFailure {
    if (error.status === 404) return { ok: false, kind: notFoundKind, error };
    if (error.status === 409) return { ok: false, kind: 'already-linked', error };
    return { ok: false, kind: 'error', error };
}

/** Parses a 2xx body with `schema`, or returns an `invalid-response` failure. */
function parseWith<T>({
    schema,
    data,
    label
}: {
    readonly schema: ZodType<T>;
    readonly data: unknown;
    readonly label: string;
}): WhatsAppAssistantResult<T> {
    const parsed = schema.safeParse(data);
    if (parsed.success) return { ok: true, data: parsed.data };
    return {
        ok: false,
        kind: 'invalid-response',
        error: { status: 502, message: `Invalid ${label} response`, code: 'INVALID_RESPONSE' }
    };
}

/** Links and unlinks the actor's WhatsApp number and reads the link status. */
export const whatsappAssistantApi = {
    /**
     * `POST /api/v1/protected/whatsapp-assistant/link-code`.
     *
     * Creates a single-use code the owner sends from the number to link. The
     * plain code is shown once and never stored by the API.
     *
     * @returns The code, its expiry and the `wa.me` deep link (or `null`), or a
     *   `disabled` (flag off) / `already-linked` / `invalid-response` / `error`
     *   failure.
     */
    async createLinkCode(): Promise<WhatsAppAssistantResult<WhatsAppLinkCodeResponse>> {
        const result: ApiResult<unknown> = await apiClient.postProtected<unknown>({
            path: '/api/v1/protected/whatsapp-assistant/link-code'
        });
        if (!result.ok) return toFailure({ error: result.error, notFoundKind: 'disabled' });
        return parseWith({
            schema: WhatsAppLinkCodeResponseSchema,
            data: result.data,
            label: 'whatsapp link-code'
        });
    },

    /**
     * `GET /api/v1/protected/whatsapp-assistant/link`.
     *
     * Reads whether the actor has an active link, plus the assistant's access
     * and this month's usage.
     *
     * @param input.cookieHeader - Forwarded session cookie during SSR.
     */
    async getLinkStatus({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    }): Promise<WhatsAppAssistantResult<WhatsAppLinkStatusResponse>> {
        const result: ApiResult<unknown> = await apiClient.getProtected<unknown>({
            path: '/api/v1/protected/whatsapp-assistant/link',
            cookieHeader
        });
        if (!result.ok) return toFailure({ error: result.error, notFoundKind: 'disabled' });
        return parseWith({
            schema: WhatsAppLinkStatusResponseSchema,
            data: result.data,
            label: 'whatsapp link status'
        });
    },

    /**
     * `DELETE /api/v1/protected/whatsapp-assistant/link`.
     *
     * Revokes the actor's active link (204, no body). A 404 here means there
     * was no active link, so it is `not-linked`, not `disabled`.
     */
    async unlink(): Promise<WhatsAppAssistantResult<undefined>> {
        const result: ApiResult<unknown> = await apiClient.delete<unknown>({
            path: '/api/v1/protected/whatsapp-assistant/link'
        });
        if (!result.ok) return toFailure({ error: result.error, notFoundKind: 'not-linked' });
        return { ok: true, data: undefined };
    }
};
