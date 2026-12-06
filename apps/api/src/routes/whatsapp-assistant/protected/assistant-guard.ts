/**
 * Shared feature switch of the WhatsApp assistant protected routes (HOS-2185 T-030).
 *
 * @module routes/whatsapp-assistant/protected/assistant-guard
 */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { env } from '../../../utils/env';

/**
 * Answers 404 while `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off, as if the
 * route did not exist.
 *
 * It runs inside the handler, so it is step 5 of the error-contract order and
 * only ever sees an authenticated caller: the protected tier's authorization
 * middleware has already answered 401 to a guest (via `isGuestActor`, since the
 * guest actor carries a real UUID). An anonymous caller therefore never learns
 * whether the feature is on.
 *
 * @throws {ServiceError} `NOT_FOUND` when the assistant is switched off.
 */
export function assertAssistantEnabled(): void {
    if (!env.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Not found');
    }
}
