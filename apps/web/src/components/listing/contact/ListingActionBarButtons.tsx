/**
 * @file ListingActionBarButtons.tsx
 * @description The icon-only row of the listing mobile action bar (HOS-2579
 * §6.10). Order: Consultar (or «Ver carta»), WhatsApp, Llamar, Favorito,
 * Compartir, Comparar. An absent channel is not rendered at all: no disabled or
 * ghost button. Favorito and Compartir always render, so the bar (and the
 * pinned mobile dock) exists on every listing page. The row never wraps: past
 * {@link MAX_ROW_ACTIONS}, Compartir and Comparar move under «Más». Under
 * 348px only {@link MAX_NARROW_ROW_ACTIONS} fit beside the AI button (HOS-3107),
 * and Favorito moves under «Más» too when every channel is present.
 *
 * Session-blind (§6.10.3): every prop is a public fact computed by the page.
 * The favorite state, the compare selection and the WhatsApp entitlement live
 * in the reused islands (`FavoriteButton`, `DetailCompareButton`, the panels).
 *
 * Analytics (§6.10.4): `tel:` and `wa.me` anchors only carry
 * `data-contact-*` attributes and are reported by the page's delegated
 * `initContactLinkTracking` listener. The controls that open a panel report
 * with a direct `trackEvent`. One tap, one event.
 */
import { BarServiceIcon, ChatIcon, ForkKnifeIcon, PhoneIcon, WhatsappIcon } from '@repo/icons';
import type { MouseEvent } from 'react';
import { useSyncExternalStore } from 'react';
import { DetailCompareButton } from '@/components/accommodation/DetailCompareButton.client';
import { ShareButtons } from '@/components/ShareButtons.client';
import { FavoriteButton } from '@/components/shared/favorite/FavoriteButton.client';
import { useListingConversationAction } from '@/hooks/use-listing-conversation-action';
import { WebEvents } from '@/lib/analytics/events';
import { trackEvent } from '@/lib/analytics/umami-client';
import type { CompareCapacity, CompareUpgrade } from '@/lib/billing/compare-upgrade';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { openListingContactPanel } from '@/lib/listing-contact/listing-contact-events';
import type { VenueMenuGlyph } from '@/lib/listing-contact/venue-menu-glyph';
import styles from './ListingActionBarButtons.module.css';
import { ListingActionBarMore } from './ListingActionBarMore';
import whatsappStyles from './ListingActionBarWhatsapp.module.css';
import {
    isListingContactPanelReady,
    subscribeToListingContactReadiness
} from './listing-contact-readiness';

/** Controls that fit in one row next to the chat button on a 360px phone. */
const MAX_ROW_ACTIONS = 6;

/** The same budget on a phone narrower than {@link NARROW_QUERY} allows. */
const MAX_NARROW_ROW_ACTIONS = 5;

/**
 * Six 44px targets, five 4px gaps, the 44px AI button, its 4px gap and the
 * dock's 16px of padding need 348px.
 */
const NARROW_QUERY = '(max-width: 347px)';

/** The vertical a listing page belongs to. */
export type ListingActionBarVertical = 'accommodation' | 'experience' | 'venue';

/**
 * What position 1 does: open the contact panel, link to the venue menu, or
 * nothing. A menu's `glyph` comes from `resolveVenueMenuGlyph` (HOS-2607): a fork
 * and knife for a food venue, a drink for a nightlife venue. Absent means `food`.
 */
export type ListingActionBarPrimary =
    /**
     * `labelKey` renames the button's accessible name, e.g. «Consultar nuevas
     * fechas» (HOS-1040). The visible caption stays the short inquiry caption.
     */
    | { readonly kind: 'inquire'; readonly labelKey?: string }
    | {
          readonly kind: 'menu';
          readonly href: string;
          readonly glyph?: VenueMenuGlyph;
          readonly alsoInquire?: boolean;
      }
    | null;

/**
 * Venue or experience WhatsApp marker from the public payload (HOS-2256,
 * HOS-2709). Number-free: the number is read by signed-in visitors inside the
 * contact panel. `null` means no button.
 */
export type ListingActionBarWhatsapp = { readonly mode: 'LOGGED_IN_ONLY' } | null;

/** Listing compare control, any vertical (the `CAN_COMPARE_ACCOMMODATIONS` gate stays in the island). */
export interface ListingActionBarCompare {
    readonly thumbnailUrl?: string;
    /** Public catalog names of the plans carrying the entitlement (HOS-2554). */
    readonly planName?: string | null;
    readonly planCapacity?: number;
    /** Public catalog comparison facts (HOS-2761, `readComparePlan`). */
    readonly freeCapacity?: CompareCapacity;
    readonly upgrades?: readonly CompareUpgrade[];
}

/** Public, session-blind inputs of the action row. */
export interface ListingActionBarButtonsProps {
    readonly vertical: ListingActionBarVertical;
    readonly listingId: string;
    readonly listingName: string;
    readonly locale: SupportedLocale;
    readonly panelId: string;
    /** In-page anchor the panel controls fall back to before the panel hydrates. */
    readonly fallbackHref: string;
    readonly primary: ListingActionBarPrimary;
    /** Accommodation only: the listing publishes WhatsApp (the HOS-19 gate runs in the panel). */
    readonly hasWhatsapp: boolean;
    /** Venue and experience only. */
    readonly whatsapp: ListingActionBarWhatsapp;
    /** Already-normalized `tel:` href, `null` without a public phone. */
    readonly phoneHref: string | null;
    /** Canonical URL of the listing for the share control. */
    readonly shareUrl: string;
    /** Accommodation only; `null` hides Comparar. */
    readonly compare: ListingActionBarCompare | null;
}

function subscribeToNarrowViewport(onChange: () => void): () => void {
    const query = window.matchMedia?.(NARROW_QUERY);
    query?.addEventListener('change', onChange);
    return () => query?.removeEventListener('change', onChange);
}

/** False on the server: the cached page is rendered for the wider row. */
function useIsNarrowViewport(): boolean {
    return useSyncExternalStore(
        subscribeToNarrowViewport,
        () => window.matchMedia?.(NARROW_QUERY).matches ?? false,
        () => false
    );
}

const FAVORITE_ENTITY_TYPES = {
    accommodation: 'ACCOMMODATION',
    venue: 'VENUE',
    experience: 'EXPERIENCE'
} as const;

/** Renders the action row. Every control has an i18n accessible name and a ≥44px target. */
export function ListingActionBarButtons({
    vertical,
    listingId,
    listingName,
    locale,
    panelId,
    fallbackHref,
    primary,
    hasWhatsapp,
    whatsapp,
    phoneHref,
    shareUrl,
    compare
}: ListingActionBarButtonsProps) {
    const { t } = createTranslations(locale);
    const maxRowActions = useIsNarrowViewport() ? MAX_NARROW_ROW_ACTIONS : MAX_ROW_ACTIONS;
    const alsoInquire = vertical === 'venue' && primary?.kind === 'menu' && primary.alsoInquire;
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

    function openPanel({
        event,
        focus
    }: {
        readonly event: MouseEvent<HTMLAnchorElement>;
        readonly focus: 'form' | 'whatsapp';
    }): void {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Channel-only verticals have no form: opening their panel is not a channel,
        // so only a WhatsApp intent (or the links inside the panel) is reported.
        if (vertical === 'accommodation' || alsoInquire || focus === 'whatsapp') {
            trackEvent(WebEvents.ListingContactClicked, {
                listing_id: listingId,
                vertical,
                locale,
                origin: 'bar',
                channel: focus === 'form' ? 'form_open' : 'whatsapp'
            });
        }
        if (!isListingContactPanelReady({ panelId })) return;
        event.preventDefault();
        // Safari does not focus clicked links. Give Dialog a trigger to restore.
        event.currentTarget.focus({ preventScroll: true });
        openListingContactPanel({ origin: 'bar', focus: focus === 'form' ? undefined : focus });
    }

    const opensWhatsappPanel =
        (vertical === 'accommodation' && hasWhatsapp) ||
        (vertical !== 'accommodation' && whatsapp?.mode === 'LOGGED_IN_ONLY');

    const inPageMenu = primary?.kind === 'menu' && primary.href.startsWith('#');
    const channelCount = [
        primary?.kind === 'menu',
        primary?.kind === 'inquire' || alsoInquire,
        opensWhatsappPanel,
        Boolean(phoneHref)
    ].filter(Boolean).length;
    // Favorite and share always exist.
    const hasOverflow = channelCount + (compare ? 1 : 0) + 2 > maxRowActions;
    // Favorite stays in the row while it fits next to the «Más» toggle.
    const favoriteOverflows = hasOverflow && channelCount + 2 > maxRowActions;
    // Venue and experience ask through a form, so «Chat» (next to the AI chat) would lie.
    const inquiryCaption = t(
        vertical === 'accommodation'
            ? 'accommodations.detail.listingContact.bar.dockChat'
            : 'accommodations.detail.listingContact.bar.dockInquire'
    );

    const trackingAttributes = {
        'data-listing-id': listingId,
        'data-vertical': vertical,
        'data-contact-origin': 'bar'
    } as const;

    const shareAndCompare = (
        <>
            <span
                className={styles.island}
                data-action="share"
            >
                <ShareButtons
                    url={shareUrl}
                    title={listingName}
                    campaign={vertical}
                    locale={locale}
                    appearance="icon"
                    iconWeight="regular"
                    label={t('accommodations.detail.listingContact.bar.actions.share')}
                    analytics={{ listingId, vertical, origin: 'bar' }}
                    className={styles.share}
                />
                <span
                    className={styles.label}
                    aria-hidden="true"
                >
                    {t('accommodations.detail.listingContact.bar.dockShare')}
                </span>
            </span>
            {compare && (
                <span
                    className={styles.island}
                    data-action="compare"
                >
                    <DetailCompareButton
                        vertical={vertical}
                        accommodationId={listingId}
                        accommodationName={listingName}
                        accommodationThumbnailUrl={compare.thumbnailUrl}
                        locale={locale}
                        planName={compare.planName}
                        planCapacity={compare.planCapacity}
                        freeCapacity={compare.freeCapacity}
                        upgrades={compare.upgrades}
                        compact
                        labels={{
                            add: t('accommodations.detail.listingContact.bar.actions.compareAdd'),
                            remove: t(
                                'accommodations.detail.listingContact.bar.actions.compareRemove'
                            )
                        }}
                        className={styles.compare}
                    />
                    <span
                        className={styles.label}
                        aria-hidden="true"
                    >
                        {t('accommodations.detail.listingContact.bar.dockCompare')}
                    </span>
                </span>
            )}
        </>
    );

    const favoriteControl = (
        <span
            className={styles.island}
            data-action="favorite"
        >
            <FavoriteButton
                entityId={listingId}
                entityType={FAVORITE_ENTITY_TYPES[vertical]}
                locale={locale}
                origin="bar"
                showUsage
                labels={{
                    add: t('accommodations.detail.listingContact.bar.actions.favoriteAdd'),
                    remove: t('accommodations.detail.listingContact.bar.actions.favoriteRemove')
                }}
                className={styles.favorite}
            />
            <span
                className={styles.label}
                aria-hidden="true"
            >
                {t('accommodations.detail.listingContact.bar.dockSave')}
            </span>
        </span>
    );

    return (
        <div
            className={styles.row}
            data-action-row
        >
            {primary?.kind === 'menu' && (
                <a
                    href={primary.href}
                    className={styles.primary}
                    aria-label={t('accommodations.detail.listingContact.bar.actions.viewMenu')}
                    target={inPageMenu ? undefined : '_blank'}
                    rel={inPageMenu ? undefined : 'noopener noreferrer'}
                    data-action="primary"
                    data-contact-channel="menu"
                    data-menu-glyph={primary.glyph ?? 'food'}
                    {...trackingAttributes}
                >
                    {/* HOS-2607: written out per glyph (not looked up in a map) so the
                        icon-manifest analyzer sees each (glyph, weight) pair. */}
                    {primary.glyph === 'nightlife' ? (
                        <BarServiceIcon
                            size={22}
                            weight="bold"
                            aria-hidden="true"
                        />
                    ) : (
                        <ForkKnifeIcon
                            size={22}
                            weight="bold"
                            aria-hidden="true"
                        />
                    )}
                    <span className={styles.label}>
                        {t('accommodations.detail.listingContact.bar.dockMenu')}
                    </span>
                </a>
            )}
            {(primary?.kind === 'inquire' || alsoInquire) && (
                <a
                    href={action.href}
                    className={alsoInquire ? styles.action : styles.primary}
                    aria-label={
                        action.hasConversation
                            ? action.label
                            : t(
                                  (primary?.kind === 'inquire' && primary.labelKey) ||
                                      'accommodations.detail.listingContact.bar.actions.inquire'
                              )
                    }
                    aria-haspopup={!action.hasConversation && panelReady ? 'dialog' : undefined}
                    data-action={alsoInquire ? 'inquire' : 'primary'}
                    onClick={
                        action.hasConversation
                            ? undefined
                            : (event) => openPanel({ event, focus: 'form' })
                    }
                >
                    <ChatIcon
                        size={22}
                        weight="bold"
                        aria-hidden="true"
                    />
                    {/* The visible caption stays short even when `labelKey`
                        renames the action: «Consultar nuevas fechas» does
                        not fit under a round button at 360px. The full
                        text lives in the accessible name above. */}
                    <span
                        className={styles.label}
                        aria-hidden="true"
                    >
                        {inquiryCaption}
                    </span>
                </a>
            )}
            {opensWhatsappPanel && (
                <a
                    href={fallbackHref}
                    className={`${styles.action} ${whatsappStyles.whatsapp}`}
                    aria-label={t('accommodations.detail.listingContact.bar.actions.whatsapp')}
                    aria-haspopup={panelReady ? 'dialog' : undefined}
                    data-action="whatsapp"
                    onClick={(event) => openPanel({ event, focus: 'whatsapp' })}
                >
                    <WhatsappIcon
                        size={22}
                        aria-hidden="true"
                    />
                    <span className={styles.label}>
                        {t('accommodations.detail.listingContact.panel.shortcuts.whatsapp')}
                    </span>
                </a>
            )}
            {phoneHref && (
                <a
                    href={phoneHref}
                    className={styles.action}
                    aria-label={t('accommodations.detail.listingContact.bar.actions.call')}
                    data-action="call"
                    data-contact-channel="phone"
                    data-interaction-kind="PHONE_CLICK"
                    {...trackingAttributes}
                >
                    {/* HOS-2607: every secondary glyph (call, share, compare, resting
                        heart) is 22px `regular`, so none reads heavier, lighter or in
                        another colour than its neighbours. The islands that size their
                        own glyph are brought to the same box by the row CSS. */}
                    <PhoneIcon
                        size={22}
                        weight="regular"
                        aria-hidden="true"
                    />
                    <span className={styles.label}>
                        {t('accommodations.detail.listingContact.bar.actions.call')}
                    </span>
                </a>
            )}
            {!favoriteOverflows && favoriteControl}
            {hasOverflow ? (
                <ListingActionBarMore
                    label={t('accommodations.detail.listingContact.bar.actions.more')}
                    caption={t('accommodations.detail.listingContact.bar.dockMore')}
                >
                    {favoriteOverflows && favoriteControl}
                    {shareAndCompare}
                </ListingActionBarMore>
            ) : (
                shareAndCompare
            )}
        </div>
    );
}
