import { WhatsappIcon } from '@repo/icons';
import type { MouseEvent } from 'react';
import { useSyncExternalStore } from 'react';
import { useListingConversationAction } from '@/hooks/use-listing-conversation-action';
import { WebEvents } from '@/lib/analytics/events';
import { trackEvent } from '@/lib/analytics/umami-client';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { openListingContactPanel } from '@/lib/listing-contact/listing-contact-events';
import styles from './ListingContactActions.module.css';
import {
    isListingContactPanelReady,
    subscribeToListingContactReadiness
} from './listing-contact-readiness';

/** Public context required to open the contact panel from either CTA surface. */
export interface ListingContactActionsProps {
    readonly listingId: string;
    readonly vertical: 'accommodation' | 'experience' | 'venue';
    readonly locale: SupportedLocale;
    readonly hasWhatsapp: boolean;
    readonly panelId: string;
    readonly primaryLabelKey: string;
    readonly origin: 'bar' | 'summary' | 'tabs';
    /** In-page anchor the primary control falls back to before the panel is ready. */
    readonly fallbackHref?: string;
    /**
     * Turns the primary control into a plain outbound link (the venue menu). Its
     * click is reported by the page's delegated `[data-contact-channel]` listener.
     */
    readonly primaryLink?: { readonly href: string; readonly channel: 'menu' };
    /** `secondary` when another control next to it is the filled one. */
    readonly tone?: 'primary' | 'secondary';
}

/** Shared triggers; the contact anchor remains usable before panel hydration or without JS. */
export function ListingContactActions({
    listingId,
    vertical,
    locale,
    hasWhatsapp,
    panelId,
    primaryLabelKey,
    origin,
    fallbackHref = '#contact',
    primaryLink,
    tone = 'primary'
}: ListingContactActionsProps) {
    const actionClass =
        tone === 'secondary'
            ? styles.secondary
            : `${styles.primary} btn-gradient--accent btn-gradient--flat`;
    const { t } = createTranslations(locale);
    const action = useListingConversationAction({
        accommodationId: vertical === 'accommodation' ? listingId : undefined,
        locale,
        fallbackHref
    });
    const panelReady = useSyncExternalStore(
        subscribeToListingContactReadiness,
        () => isListingContactPanelReady({ panelId }),
        () => false
    );

    function activate({
        event,
        focus
    }: {
        readonly event: MouseEvent<HTMLAnchorElement>;
        readonly focus: 'form' | 'whatsapp';
    }): void {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Channel-only verticals have no form to open: opening their panel is not a
        // channel, so only the links inside it are reported.
        if (vertical === 'accommodation') {
            trackEvent(WebEvents.ListingContactClicked, {
                listing_id: listingId,
                vertical,
                locale,
                origin,
                channel: focus === 'form' ? 'form_open' : 'whatsapp'
            });
        }
        if (!isListingContactPanelReady({ panelId })) return;
        event.preventDefault();
        // Safari does not focus clicked links. Give Dialog a trigger to restore.
        event.currentTarget.focus({ preventScroll: true });
        openListingContactPanel({
            origin,
            focus: (origin === 'bar' || origin === 'tabs') && focus === 'form' ? undefined : focus
        });
    }

    return (
        <div className={styles.actions}>
            {vertical === 'accommodation' && hasWhatsapp && (
                // biome-ignore lint/a11y/useValidAnchor: navigates to the real sidebar contact section until the panel is ready.
                <a
                    href="#contact"
                    className={styles.whatsapp}
                    aria-label={t('accommodations.detail.listingContact.panel.shortcuts.whatsapp')}
                    aria-haspopup={panelReady ? 'dialog' : undefined}
                    onClick={(event) => activate({ event, focus: 'whatsapp' })}
                >
                    <WhatsappIcon
                        size={22}
                        aria-hidden="true"
                    />
                </a>
            )}
            {primaryLink ? (
                <a
                    href={primaryLink.href}
                    className={actionClass}
                    target={primaryLink.href.startsWith('#') ? undefined : '_blank'}
                    rel={primaryLink.href.startsWith('#') ? undefined : 'noopener noreferrer'}
                    data-contact-channel={primaryLink.channel}
                    data-listing-id={listingId}
                    data-vertical={vertical}
                    data-contact-origin={origin}
                >
                    {t(primaryLabelKey)}
                </a>
            ) : (
                <a
                    href={action.href}
                    className={actionClass}
                    aria-haspopup={!action.hasConversation && panelReady ? 'dialog' : undefined}
                    onClick={
                        action.hasConversation
                            ? undefined
                            : (event) => activate({ event, focus: 'form' })
                    }
                >
                    {action.hasConversation ? action.label : t(primaryLabelKey)}
                </a>
            )}
        </div>
    );
}
