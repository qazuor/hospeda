/**
 * @file ConversionPreview.tsx
 * @description What will happen to the listings of an owner if the team joins them (HOS-55,
 * docs/06 section 5): what stays, what moves, what is lost, what the team corrected and what stops
 * it. Every amount comes from the API.
 */

import { type ReactNode, useId } from 'react';
import { KeyValueList } from '@/components/account/ui/KeyValueList';
import { createTranslations } from '@/lib/i18n';
import {
    type ConversionPlanContext,
    type HiddenByDraft,
    isDraftUnknown,
    resolveHiddenByDraft
} from '@/lib/units/conversion-plan';
import { joinList } from '@/lib/units/unit-beds';
import { buildUrl } from '@/lib/urls';
import styles from './Conversion.module.css';
import { ConversionUnits } from './ConversionUnits';
import {
    type ConversionTextInput,
    describeCatalogIds,
    describeImpediment,
    describeLostItems,
    describeNotice,
    formatAmount,
    CONVERSION_ROOT as ROOT
} from './conversion-texts';

/** What moves, in the order it is told. */
const MOVES = [
    'reviews',
    'conversations',
    'photos',
    'favorites',
    'calendars',
    'calendarExports'
] as const;

/** One block of the page, with its heading. */
export function ConversionBlock({
    title,
    tone,
    children
}: {
    readonly title: string;
    readonly tone?: 'warning' | 'danger';
    readonly children: ReactNode;
}) {
    const titleId = useId();
    return (
        <section
            aria-labelledby={titleId}
            className={styles.block}
            data-tone={tone}
        >
            <h2
                id={titleId}
                className={styles.title}
            >
                {title}
            </h2>
            {children}
        </section>
    );
}

/** A list with the line that introduces it. */
function NamedList({
    label,
    items
}: {
    readonly label: string;
    readonly items: readonly string[];
}) {
    const labelId = useId();
    if (items.length === 0) return null;
    return (
        <div>
            <p
                id={labelId}
                className={styles.strong}
            >
                {label}
            </p>
            <ul
                aria-labelledby={labelId}
                className={styles.list}
            >
                {items.map((item, index) => (
                    // Two listings may have the same name.
                    // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes order
                    <li key={index}>{item}</li>
                ))}
            </ul>
        </div>
    );
}

/** Warnings that tell something that is gone, or may be. One nobody knows counts as such. */
function tellsLoss({ code }: ConversionTextInput['preview']['notices'][number]): boolean {
    switch (code) {
        case 'ADDRESS_CORRECTED':
        case 'PRICE_CORRECTED':
        case 'GROUP_INCOMPLETE':
        case 'NO_COVER':
            return false;
        default:
            return true;
    }
}

/** The listing that stays, as it will be. */
function StaysBlock({
    preview,
    hidden,
    locale
}: Omit<ConversionTextInput, 'names'> & { readonly hidden: HiddenByDraft | null }) {
    const { t } = createTranslations(locale);
    const { stays, lost } = preview;
    const root = `${ROOT}.stays`;
    const isMerge = lost.listings.length > 0;
    return (
        <ConversionBlock title={t(`${root}.title.${isMerge ? 'MERGE' : 'CONVERT'}`)}>
            <KeyValueList
                items={[
                    { key: 'name', label: t(`${root}.name`), value: stays.name },
                    {
                        key: 'address',
                        label: t(`${root}.address`),
                        value: (
                            <span className={styles.address}>
                                {buildUrl({ locale, path: `alojamientos/${stays.slug}` })}
                            </span>
                        )
                    },
                    {
                        key: 'kind',
                        label: t(`${root}.kind`),
                        value: t(`accommodations.types.${stays.type.toLowerCase()}`)
                    },
                    {
                        key: 'noun',
                        label: t(`${root}.noun`),
                        value: t(`accommodation-units.unit_noun.${stays.unitNoun}.plural`)
                    },
                    {
                        key: 'priceFrom',
                        label: t(`${root}.priceFrom`),
                        value: stays.priceFrom
                            ? formatAmount({
                                  amount: stays.priceFrom.price,
                                  currency: stays.priceFrom.currency,
                                  locale
                              })
                            : t(`${root}.noPriceFrom`)
                    },
                    {
                        key: 'summary',
                        label: t(`${root}.summary`),
                        value: stays.summary || t(`${root}.empty`)
                    },
                    {
                        key: 'text',
                        label: t(`${root}.text`),
                        value: (
                            <span className={styles.longText}>
                                {stays.description || t(`${root}.empty`)}
                            </span>
                        )
                    }
                ]}
            />
            <h3 className={styles.subtitle}>{t(`${root}.units`)}</h3>
            <ConversionUnits
                preview={preview}
                hidden={hidden}
                locale={locale}
            />
        </ConversionBlock>
    );
}

/** What passes to the listing that stays. */
function MovesBlock({ preview, locale }: Omit<ConversionTextInput, 'names'>) {
    const { t } = createTranslations(locale);
    const root = `${ROOT}.moves`;
    const moved = MOVES.filter((key) => preview.moves[key] > 0);
    return (
        <ConversionBlock
            title={t(`${root}.${preview.lost.listings.length > 0 ? 'title' : 'titleSingle'}`)}
        >
            {moved.length === 0 ? (
                <p className={styles.text}>{t(`${root}.none`)}</p>
            ) : (
                <KeyValueList
                    items={moved.map((key) => ({
                        key,
                        label: t(`${root}.${key}`),
                        value: preview.moves[key]
                    }))}
                />
            )}
        </ConversionBlock>
    );
}

/** What is not kept. */
function LostBlock({ preview, names, locale }: ConversionTextInput) {
    const { t } = createTranslations(locale);
    const root = `${ROOT}.lost`;
    const { listings, items, featureIds, amenityIds } = preview.lost;
    const isEmpty = [listings, items, featureIds, amenityIds].every(({ length }) => length === 0);
    const isNothing = isEmpty && !preview.notices.some(tellsLoss);
    return (
        <ConversionBlock
            title={t(`${root}.title`)}
            tone={isNothing ? undefined : 'danger'}
        >
            {isEmpty ? (
                <p className={styles.text}>{t(`${root}.${isNothing ? 'none' : 'seeWarnings'}`)}</p>
            ) : null}
            <NamedList
                label={t(`${root}.listings`)}
                items={listings.map(({ name }) => name)}
            />
            {listings.length > 0 ? <p className={styles.text}>{t(`${root}.redirect`)}</p> : null}
            <NamedList
                label={t(`${root}.items`)}
                items={describeLostItems({ items, locale })}
            />
            <NamedList
                label={t(`${root}.amenities`)}
                items={describeCatalogIds({ ids: amenityIds, names: names.amenities, locale })}
            />
            <NamedList
                label={t(`${root}.features`)}
                items={describeCatalogIds({ ids: featureIds, names: names.features, locale })}
            />
        </ConversionBlock>
    );
}

/** Props of {@link ConversionPreview}. */
export interface ConversionPreviewProps extends ConversionTextInput {
    /** The listings of the owner today. `null` when they could not be read. */
    readonly listings: ConversionPlanContext['listings'];
    /** The owner already accepted: what stops it does not stop the answer. */
    readonly isAccepted: boolean;
}

/**
 * The proposal in plain words.
 *
 * @param props - See {@link ConversionPreviewProps}
 */
export function ConversionPreview({
    preview,
    names,
    listings,
    isAccepted,
    locale
}: ConversionPreviewProps) {
    const { t } = createTranslations(locale);
    const { notices, impediments } = preview;
    const hidden = resolveHiddenByDraft({ preview, listings });
    const blocked = `${ROOT}.blocked${isAccepted ? '.accepted' : ''}`;
    return (
        <>
            {impediments.length > 0 ? (
                <ConversionBlock
                    title={t(`${blocked}.title`)}
                    tone="danger"
                >
                    <ul className={styles.list}>
                        {impediments.map((impediment) => (
                            <li key={`${impediment.code}:${impediment.listingIds.join()}`}>
                                {describeImpediment({ impediment, preview, locale })}
                            </li>
                        ))}
                    </ul>
                    <p className={styles.text}>{t(`${blocked}.help`)}</p>
                </ConversionBlock>
            ) : null}
            {hidden ? (
                <ConversionBlock
                    title={t(`${ROOT}.hidden.title`)}
                    tone="danger"
                >
                    <p className={styles.text}>
                        {hidden.published.length > 0
                            ? t(`${ROOT}.hidden.published`, undefined, {
                                  names: joinList({ items: hidden.published, locale })
                              })
                            : t(`${ROOT}.hidden.text`)}
                    </p>
                </ConversionBlock>
            ) : null}
            {!hidden && isDraftUnknown({ preview, listings }) ? (
                <p className={styles.text}>{t(`${ROOT}.hidden.unchecked`)}</p>
            ) : null}
            <StaysBlock
                preview={preview}
                hidden={hidden}
                locale={locale}
            />
            {notices.length > 0 ? (
                <ConversionBlock
                    title={t(`${ROOT}.warnings.title`)}
                    tone="warning"
                >
                    <ul className={styles.list}>
                        {notices.map((notice, index) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes order
                            <li key={index}>
                                {describeNotice({ notice, preview, names, locale })}
                            </li>
                        ))}
                    </ul>
                </ConversionBlock>
            ) : null}
            <LostBlock
                preview={preview}
                names={names}
                locale={locale}
            />
            <MovesBlock
                preview={preview}
                locale={locale}
            />
        </>
    );
}
