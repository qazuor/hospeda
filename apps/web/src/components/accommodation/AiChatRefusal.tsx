/**
 * @file AiChatRefusal.tsx
 * @description Error bubble of the listing AI chat (HOS-2674). Besides the generic
 * failure copy it tells apart the two monthly refusals that share the
 * `LIMIT_REACHED` code:
 *
 *  - the OWNER's quota ran out: a tourist-facing message and, when the listing
 *    has the contact flow, a "Consultar" button;
 *  - the TOURIST's own quota ran out: the at-limit message with the renewal date
 *    and the catalog upsell.
 *
 * The bubble sits in the chat's polite live region, which is what announces it.
 *
 * @module AiChatRefusal
 */

import { AnalyticsEvents } from '@repo/analytics';
import type { AiChatEntityType } from '@repo/schemas';
import type { AiQuotaView } from '@/hooks/use-ai-quota-view';
import { resolveAiChatCopy, resolveChatError } from '@/lib/ai-chat-copy';
import { trackEvent } from '@/lib/analytics/umami-client';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './AiChatWidget.module.css';
import { AiQuotaCounter, isAiQuotaExhausted } from './AiQuotaCounter';

/** API message keys that tell the two `LIMIT_REACHED` refusals apart. */
export const OWNER_LIMIT_MESSAGE_KEY = 'accommodations.aiChat.ownerLimitReached';
export const CONSUMER_LIMIT_MESSAGE_KEY = 'accommodations.aiChat.consumerLimitReached';

/** Inputs of {@link AiChatRefusal}. */
export interface AiChatRefusalProps {
    readonly entityType: AiChatEntityType;
    /** The listing the chat is about (analytics). */
    readonly entityId: string;
    readonly locale: SupportedLocale;
    readonly errorCode: string | null;
    readonly errorMessage: string | null;
    /** The listing has the contact flow, so a Consultar button can be offered. */
    readonly canConsult: boolean;
    /** Opens the listing contact panel. */
    readonly onConsult: () => void;
    /** The tourist's balance, once the usage endpoint answered. */
    readonly quota?: AiQuotaView;
}

/**
 * Whether the refusal is the tourist's own monthly quota.
 *
 * @param input.errorCode - API error code.
 * @param input.errorMessage - API error message (an i18n key).
 */
export function isTouristLimitRefusal({
    errorCode,
    errorMessage
}: Pick<AiChatRefusalProps, 'errorCode' | 'errorMessage'>): boolean {
    return errorCode === 'LIMIT_REACHED' && errorMessage === CONSUMER_LIMIT_MESSAGE_KEY;
}

/**
 * Renders the chat's error bubble.
 *
 * @param props - {@link AiChatRefusalProps}
 */
export function AiChatRefusal({
    entityType,
    entityId,
    locale,
    errorCode,
    errorMessage,
    canConsult,
    onConsult,
    quota
}: AiChatRefusalProps) {
    const { t } = createTranslations(locale);
    const copy = (suffix: string): string => resolveAiChatCopy({ t, entityType, suffix });

    if (errorCode === 'LIMIT_REACHED' && errorMessage === OWNER_LIMIT_MESSAGE_KEY) {
        return (
            <div className={styles.errorBubble}>
                {canConsult ? copy('ownerLimitReached') : copy('ownerLimitReachedNoConsult')}
                {canConsult && (
                    <p>
                        <button
                            type="button"
                            className={styles.resetButton}
                            onClick={() => {
                                trackEvent(AnalyticsEvents.aiChatOwnerLimitConsultClicked, {
                                    listing_id: entityId,
                                    vertical: entityType,
                                    locale
                                });
                                onConsult();
                            }}
                        >
                            {copy('ownerLimitConsultCta')}
                        </button>
                    </p>
                )}
            </div>
        );
    }

    if (isTouristLimitRefusal({ errorCode, errorMessage })) {
        // With the balance known the message carries the renewal date and the
        // catalog upsell; before it arrives the calendar-month fallback shows.
        if (quota && isAiQuotaExhausted({ balance: quota.balance }).exhausted) {
            return (
                <div className={styles.errorBubble}>
                    <AiQuotaCounter
                        balance={quota.balance}
                        resetsAt={quota.resetsAt}
                        locale={locale}
                        kind="chat"
                        upsell={quota.upsell}
                    />
                </div>
            );
        }
        return (
            <div className={styles.errorBubble}>
                {resolveChatError({ t, entityType, code: errorCode, message: errorMessage })}
                <p>
                    <a href={buildUrl({ locale, path: 'planes/turistas/precios/' })}>
                        {t('accommodations.aiChat.consumerLimitUpgradeCta')}
                    </a>
                </p>
            </div>
        );
    }

    return (
        <div className={styles.errorBubble}>
            {resolveChatError({ t, entityType, code: errorCode, message: errorMessage })}
        </div>
    );
}
