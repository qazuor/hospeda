/**
 * @file ConversionPreview.tsx
 * @description What will happen to the listings of an owner if the team joins them (HOS-55,
 * docs/06 section 5): what stays, what moves, what is lost, what the team corrected and what stops
 * it. Every amount comes from the API.
 */

import { type ReactNode, useId } from 'react';
import { KeyValueList } from '@/components/account/ui/KeyValueList';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './Conversion.module.css';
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

/** The listing that stays, as it will be. */
function StaysBlock({ preview, locale }: Omit<ConversionTextInput, 'names'>) {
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
            {stays.groups.length === 0 ? (
                <p className={styles.text}>{t(`${root}.noUnits`)}</p>
            ) : (
                <ul className={styles.groups}>
                    {stays.groups.map((group) => (
                        <li
                            key={group.id}
                            className={styles.group}
                        >
                            <span className={styles.strong}>
                                {group.name || t(`${root}.empty`)}
                            </span>
                            <span>
                                {t(`${root}.quantity`, undefined, { count: group.unitCount })}
                            </span>
                            <span>
                                {group.capacity === null
                                    ? t(`${root}.noCapacity`)
                                    : t(`${root}.capacity`, undefined, { count: group.capacity })}
                            </span>
                            <span>
                                {group.priceMinor === null
                                    ? t(`${root}.noPrice`)
                                    : t(`${root}.price`, undefined, {
                                          price: formatAmount({
                                              amount: group.priceMinor / 100,
                                              currency: group.currency,
                                              locale
                                          })
                                      })}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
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
    const isNothing = [listings, items, featureIds, amenityIds].every(({ length }) => length === 0);
    return (
        <ConversionBlock
            title={t(`${root}.title`)}
            tone={isNothing ? undefined : 'danger'}
        >
            {isNothing ? <p className={styles.text}>{t(`${root}.none`)}</p> : null}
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

/**
 * The proposal in plain words.
 *
 * @param props - The preview, the names it does not carry and the locale
 */
export function ConversionPreview({ preview, names, locale }: ConversionTextInput) {
    const { t } = createTranslations(locale);
    const { notices, impediments } = preview;
    return (
        <>
            {impediments.length > 0 ? (
                <ConversionBlock
                    title={t(`${ROOT}.blocked.title`)}
                    tone="danger"
                >
                    <ul className={styles.list}>
                        {impediments.map((impediment) => (
                            <li key={`${impediment.code}:${impediment.listingIds.join()}`}>
                                {describeImpediment({ impediment, preview, locale })}
                            </li>
                        ))}
                    </ul>
                    <p className={styles.text}>{t(`${ROOT}.blocked.help`)}</p>
                </ConversionBlock>
            ) : null}
            <StaysBlock
                preview={preview}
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
