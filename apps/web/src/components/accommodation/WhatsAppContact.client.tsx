/**
 * @file WhatsAppContact.client.tsx
 * @description WhatsApp contact block for an accommodation detail page (HOS-19,
 * HOS-2709).
 *
 * Renders one of two states, decided by the session alone (no plan is consulted):
 *   1. sign-in prompt, for an anonymous visitor: no number is shown or sent.
 *   2. a one-click `wa.me` deep link, for any signed-in account (free or VIP).
 * While a signed-in lookup is pending, or when the owner configured no number,
 * nothing renders.
 *
 * **Why this is an island** (HOS-369 WB0-7). The page is edge-cacheable, so a
 * number in the HTML would be served to every subsequent visitor for the whole
 * TTL. The server therefore renders the anonymous variant, and the viewer's
 * session asks the protected endpoint after hydration through
 * `useListingWhatsapp`, the one reader every listing contact surface shares.
 */

import { WhatsappIcon } from '@repo/icons';
import type { MouseEventHandler, ReactNode } from 'react';
import { useId } from 'react';
import { useListingWhatsapp } from '@/hooks/use-listing-whatsapp';
import { WebEvents } from '@/lib/analytics/events';
import { UMAMI_BLOCK_PROPS } from '@/lib/analytics/recording-block';
import { trackEvent } from '@/lib/analytics/umami-client';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildWhatsAppLink } from '@/lib/whatsapp';
import styles from './WhatsAppContact.module.css';

/** Public listing context for the WhatsApp block. */
export interface WhatsAppContactProps {
    /** Accommodation whose host WhatsApp is being requested. */
    readonly accommodationId: string;
    /** Accommodation name, used in the prefilled WhatsApp message. */
    readonly accommodationName: string;
    /** Sign-in URL that returns to this page, for anonymous visitors. */
    readonly signInHref: string;
    /** Called when the visitor leaves for the sign-in page through this link. */
    readonly onSignIn?: MouseEventHandler<HTMLAnchorElement>;
    readonly locale: SupportedLocale;
    readonly origin?: 'panel' | 'sidebar';
    /** Embed the compact channel in a form layout, keeping its protected lookup here. */
    readonly renderLayout?: (input: {
        readonly channel: ReactNode;
        readonly primary: boolean;
    }) => ReactNode;
}

/**
 * WhatsApp contact block.
 *
 * Only mount this when the accommodation actually has a WhatsApp number
 * (`accommodation.hasWhatsapp`) — that flag is owner-derived and public, so it
 * lives on the shared-cached payload and is safe to branch on server-side.
 *
 * @param props - Accommodation context, sign-in href, and locale (RO-RO).
 */
export function WhatsAppContact({
    accommodationId,
    accommodationName,
    signInHref,
    onSignIn,
    locale,
    origin = 'sidebar',
    renderLayout
}: WhatsAppContactProps) {
    const { t } = createTranslations(locale);
    const lookup = useListingWhatsapp({ vertical: 'accommodation', listingId: accommodationId });
    const descriptionId = useId();

    // A signed-in lookup that is pending, or no configured number: nothing to show.
    if (lookup.status === 'loading' || lookup.status === 'none')
        return renderLayout?.({ channel: null, primary: false }) ?? null;
    const number = lookup.status === 'ready' ? lookup.number : null;

    const title = t('accommodations.detail.whatsapp.title', 'Contacto por WhatsApp');
    const ctaLabel = t('accommodations.detail.whatsapp.cta', 'Consultar por WhatsApp');
    const numberLabel = t('accommodations.detail.whatsapp.numberLabel', 'WhatsApp del anfitrión');

    // --- wa.me deep link ---
    // Built by the shared helper so the phone is sanitized the one way wa.me
    // accepts (bare digits, no leading '+') — see `@/lib/whatsapp`.
    const message = t('accommodations.detail.whatsapp.messageTemplate', undefined, {
        name: accommodationName
    });
    const waUrl = number
        ? (buildWhatsAppLink({ phone: number, message }).url ?? undefined)
        : undefined;
    // A stored value that cannot become a link is shown as nothing, never as a dead button.
    if (lookup.status === 'ready' && !waUrl)
        return renderLayout?.({ channel: null, primary: false }) ?? null;

    const channel = (
        <section
            className={renderLayout ? styles.compact : styles.root}
            {...UMAMI_BLOCK_PROPS}
        >
            {!renderLayout && <h3 className={styles.title}>{title}</h3>}

            {lookup.status === 'guest' && renderLayout ? (
                <p className={styles.gateLine}>
                    {t('accommodations.detail.whatsapp.compactGate')}
                    {' · '}
                    <a
                        className={styles.plansLink}
                        href={signInHref}
                        onClick={onSignIn}
                    >
                        {t('accommodations.detail.whatsapp.signInCta')}
                    </a>
                </p>
            ) : lookup.status === 'guest' ? (
                <div className={styles.upsell}>
                    <p className={styles.upsellText}>
                        {t('accommodations.detail.whatsapp.signInText')}
                    </p>
                    <a
                        className={styles.upsellCta}
                        href={signInHref}
                        onClick={onSignIn}
                    >
                        {t('accommodations.detail.whatsapp.signInCta')}
                    </a>
                </div>
            ) : (
                <>
                    <a
                        href={waUrl}
                        className={styles.button}
                        data-interaction-kind="WHATSAPP_CLICK"
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={ctaLabel}
                        aria-describedby={renderLayout ? descriptionId : undefined}
                        onClick={() =>
                            trackEvent(WebEvents.ListingContactClicked, {
                                listing_id: accommodationId,
                                vertical: 'accommodation',
                                channel: 'whatsapp',
                                origin,
                                is_whatsapp_entitled: true,
                                locale
                            })
                        }
                    >
                        <WhatsappIcon
                            size={20}
                            aria-hidden="true"
                        />
                        <span>{ctaLabel}</span>
                    </a>
                    {renderLayout && (
                        <div
                            id={descriptionId}
                            className={styles.preview}
                        >
                            <p>
                                {numberLabel}: {number}
                            </p>
                            <p>
                                {t('accommodations.detail.whatsapp.previewLabel')}:{' '}
                                <span>{message}</span>
                            </p>
                        </div>
                    )}
                </>
            )}
        </section>
    );
    return renderLayout ? renderLayout({ channel, primary: lookup.status === 'ready' }) : channel;
}
