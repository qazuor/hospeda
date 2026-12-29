import { z } from 'zod';
import { DockPortal } from '@/components/shared/dock/DockPortal';
import { useLiveSoldOut } from '@/hooks/use-live-sold-out';
import { ASK_NEW_DATES_KEY } from '@/lib/experience/sold-out-store';
import { createTranslations } from '@/lib/i18n';
import { LISTING_BAR_TEL_HREF_PATTERN } from '@/lib/listing-contact/listing-action-bar';
import {
    getListingContactPrice,
    listingContactPriceSchema
} from '@/lib/listing-contact/listing-contact-price';
import { venueMenuGlyphSchema } from '@/lib/listing-contact/venue-menu-glyph';
import { ListingActionBarButtons } from './ListingActionBarButtons';
import styles from './ListingContactBar.module.css';

/** A catalog comparison cap: a positive count, or `'unlimited'` (HOS-2761). */
const compareCapacitySchema = z.union([z.number().int().positive(), z.literal('unlimited')]);

const propsSchema = z
    .object({
        vertical: z.enum(['accommodation', 'experience', 'venue']),
        listingId: z.string().min(1),
        listingName: z.string().min(1),
        locale: z.enum(['es', 'en', 'pt']),
        price: listingContactPriceSchema,
        panelId: z.string().min(1),
        /** Listing preview: shown disabled. The dock portal leaves any `inert` parent. */
        inert: z.boolean().default(false),
        fallbackHref: z
            .string()
            .regex(/^#[\w-]+$/)
            .default('#contact'),
        /** Position 1: the panel («Consultar»), the venue menu («Ver carta») or nothing. */
        primary: z
            .union([
                z
                    .object({ kind: z.literal('inquire'), labelKey: z.string().optional() })
                    .readonly(),
                z
                    .object({
                        kind: z.literal('menu'),
                        /** The external menu, or the in-page anchor of the page's own carta. */
                        href: z.union([z.string().url(), z.string().regex(/^#[\w-]+$/)]),
                        alsoInquire: z.boolean().optional(),
                        /** HOS-2607: fork and knife (`food`) or a drink (`nightlife`). */
                        glyph: venueMenuGlyphSchema.default('food')
                    })
                    .readonly()
            ])
            .nullable(),
        /**
         * Accommodation only (HOS-19 gate resolved inside the panel). The public
         * payload types it optional, and an absent flag must not reject the props:
         * a rejected bar renders nothing and unpins the dock.
         */
        hasWhatsapp: z.boolean().default(false),
        /**
         * Venue and experience only: the number-free WhatsApp marker (HOS-2256,
         * HOS-2709). A historic `PUBLIC` block, with its number, fails this
         * schema's allow-list and is stripped to the marker by the page transform.
         */
        whatsapp: z
            .object({ mode: z.literal('LOGGED_IN_ONLY') })
            .readonly()
            .nullable()
            .default(null),
        phoneHref: z.string().regex(LISTING_BAR_TEL_HREF_PATTERN).nullable(),
        shareUrl: z.string().url(),
        /** Experience only (HOS-1040, P-183): re-decided on the client. */
        soldOut: z.boolean().optional(),
        compare: z
            .object({
                thumbnailUrl: z.string().optional(),
                planName: z.string().nullable().optional(),
                planCapacity: z.number().int().positive().optional(),
                freeCapacity: compareCapacitySchema.optional(),
                upgrades: z
                    .array(
                        z.object({ name: z.string(), capacity: compareCapacitySchema }).readonly()
                    )
                    .readonly()
                    .optional()
            })
            .readonly()
            .nullable()
            .default(null)
    })
    .readonly();

/** Session-blind props for the listing's mobile dock control. */
export type ListingContactBarProps = z.input<typeof propsSchema>;

/**
 * Renders the listing price and the icon-only action row (HOS-2579 §6.10) in
 * the measured mobile dock. Favorito and Compartir always exist, so the bar
 * (and therefore the pinned `contact` dock slot) renders on every listing page.
 */
export function ListingContactBar(props: ListingContactBarProps) {
    const soldOut = useLiveSoldOut(props.soldOut);
    const parsed = propsSchema.safeParse(props);
    if (!parsed.success) return null;
    const { price, inert, soldOut: _initial, ...actions } = parsed.data;
    const display = getListingContactPrice({ price, locale: actions.locale });

    return (
        <DockPortal slot="contact">
            <div
                className={styles.bar}
                data-dock-item
                inert={inert}
            >
                {/* HOS-2964: with no price there is no price line. «Consultar precio»
                    next to a «Consultar» button said the same thing twice, so the
                    button is the single invitation to ask. */}
                {display && !display.onRequest && (
                    <p
                        className={styles.price}
                        data-price-state="amount"
                    >
                        {display.unit && (
                            <span className={styles.prefix}>
                                {createTranslations(actions.locale).t(
                                    'accommodations.detail.pricing.from'
                                )}
                            </span>
                        )}
                        <span className={styles.line}>
                            <strong className={styles.amount}>{display.amount}</strong>
                            {display.unit && <span className={styles.unit}>{display.unit}</span>}
                        </span>
                    </p>
                )}
                <ListingActionBarButtons
                    {...actions}
                    // Sold out, the only contact offered is «Consultar nuevas fechas».
                    {...(soldOut && actions.primary?.kind === 'inquire'
                        ? {
                              primary: { kind: 'inquire', labelKey: ASK_NEW_DATES_KEY } as const,
                              phoneHref: null
                          }
                        : {})}
                />
            </div>
        </DockPortal>
    );
}
