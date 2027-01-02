/**
 * @file describe-error.ts
 * @description The one way a screen turns a caught value into the text it shows (HOS-4596).
 *
 * A server `message` is written for logs: it is often English and embeds ids. It reaches
 * the screen only when it is a 4xx reason somebody wrote in Spanish.
 */

import type { TranslationKey } from '@repo/i18n';
import { isApiContractError } from './api-contract-error';
import { isApiError } from './api-error';
import { contractErrorMessage } from './contract-error-message';
import { reportError } from './error-reporter';
import { readApiRefusal } from './read-api-refusal';
import { statusText } from './toast-error';
import { translateRefusalReason } from './translate-api-error';

/** Words a Spanish sentence almost always has and an English one does not. */
const SPANISH_WORD =
    /(?<![\p{L}\p{N}_-])(el|la|los|las|de|del|que|un|una|por|para|ya|sin|hay|con|se|sólo|debe|está|clave)(?![\p{L}\p{N}_-])/iu;

/** Quoted values (a name, a slug) do not say in which language the sentence is. */
const QUOTED_TEXT = /"[^"]*"|'[^']*'|`[^`]*`|“[^”]*”|«[^»]*»/g;

/** Serialized payloads, markup and UUIDs are not text for people. */
const TECHNICAL_TEXT = /^\s*[[{<]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Errors already reported, so a message computed on every render reports once. */
const reported = new WeakSet<object>();

/** The message of `error` when a person can read it as it is, or `null`. */
function readableMessage(error: unknown): string | null {
    if (!(error instanceof Error)) return null;
    if (isApiError(error) && error.status >= 500) return null;
    const { message } = error;
    const prose = message.replace(QUOTED_TEXT, ' ');
    return SPANISH_WORD.test(prose) && !TECHNICAL_TEXT.test(message) ? message : null;
}

/**
 * The text to show for a failure: the translated `error.reason`, else a readable Spanish
 * message. With neither, the error is reported and a 4xx says what its status means
 * (403, 404, 409…); anything else shows `fallback`.
 *
 * @param input.error - The caught value.
 * @param input.t - The panel's `t`.
 * @param input.fallback - The caller's own general text for the action that failed.
 * @param input.wrapReason - Optional frame for a reason, e.g. "The API refused: …".
 * @param input.report - `false` for a refusal that is not a failure of ours.
 * @returns A text with no raw server message in it.
 *
 * @example
 * ```ts
 * addToast({ message: describeError({ error, t, fallback: t('error.form.save-failed') }) });
 * ```
 */
export function describeError({
    error,
    t,
    fallback,
    wrapReason,
    report = true
}: {
    readonly error: unknown;
    readonly t: (key: TranslationKey, params?: Record<string, unknown>) => string;
    readonly fallback: string;
    readonly wrapReason?: (reason: string) => string;
    readonly report?: boolean;
}): string {
    if (isApiContractError(error)) return contractErrorMessage({ error, t });
    const translated = readApiRefusal(error)?.reason
        ? translateRefusalReason({ error, t, fallback: '' })
        : '';
    const reason = translated || readableMessage(error);
    if (reason) return wrapReason ? wrapReason(reason) : reason;
    if (report && typeof error === 'object' && error !== null && !reported.has(error)) {
        reported.add(error);
        reportError({ error, source: 'describeError' });
    }
    if (isApiError(error) && error.isClientError()) return statusText(error.status) ?? fallback;
    return fallback;
}
