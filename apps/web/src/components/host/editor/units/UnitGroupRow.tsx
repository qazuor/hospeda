/**
 * @file UnitGroupRow.tsx
 * @description One group of identical units in the owner's list (HOS-55): what it is, its price,
 * its status and what can be done with it.
 */

import { ChevronDownIcon, ChevronUpIcon, ImageIcon } from '@repo/icons';
import { getMediaUrl } from '@repo/media';
import type { OwnerListedUnitGroup } from '@repo/schemas';
import type { ReactNode } from 'react';
import { Button } from '@/components/account/ui/Button';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { ListRow } from '@/components/account/ui/ListRow';
import { StatusPill } from '@/components/account/ui/StatusPill';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { describeBeds } from '@/lib/units/unit-beds';
import styles from './UnitGroupList.module.css';
import { resolveUnitGroupStatus, type UnitGroupStatus } from './unit-group-status';
import { buildUnitGroupUrl } from './unit-pages';
import type { UnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor';

/** Which way a group moves in the list. */
export type MoveDelta = -1 | 1;

/** Props of {@link UnitGroupRow}. */
export interface UnitGroupRowProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly group: OwnerListedUnitGroup;
    readonly words: UnitWords;
    /** The status of the listing: only in a published one can a group be published by itself. */
    readonly publicationStatus: string;
    /** Whether the units in repair of this listing take a place in the plan. */
    readonly repairUsesPlan: boolean;
    /** Whether the pages that add and edit a group exist. */
    readonly hasGroupPages: boolean;
    readonly isFirst: boolean;
    readonly isLast: boolean;
    /** Another change is being saved. */
    readonly isBusy: boolean;
    /** This group is being published. */
    readonly isPublishing: boolean;
    readonly onMove: (delta: MoveDelta) => void;
    readonly onPublish: (unitIds: readonly string[]) => void;
}

/** The size of the group: "Hasta 4 personas, 1 cama doble y 2 simples". */
function describeSize({
    group: { saleMode, capacity, beds },
    locale
}: {
    readonly group: OwnerListedUnitGroup;
    readonly locale: SupportedLocale;
}): string {
    const { t, tPlural } = createTranslations(locale);
    if (saleMode === 'BED') {
        return capacity
            ? tPlural('accommodations.units.card.soldByBedCount', capacity)
            : t('accommodations.units.card.soldByBed');
    }
    return [
        capacity ? tPlural('accommodations.units.card.guests', capacity) : null,
        describeBeds({ beds, locale })
    ]
        .filter((text) => text !== null)
        .join(', ');
}

/** The pills of a group: its status first, then what else is true of some of its units. */
function StatusPills({
    status: { kind, total, shown, stored, inRepair },
    gender,
    locale
}: {
    readonly status: UnitGroupStatus;
    readonly gender: UnitWords['gender'];
    readonly locale: SupportedLocale;
}) {
    const { t, tPlural } = createTranslations(locale);
    const publishedPill =
        shown === total ? (
            <StatusPill tone="success">{t(`${ROOT}.status.published.${gender}`)}</StatusPill>
        ) : (
            <StatusPill tone="info">
                {tPlural(`${ROOT}.status.partial.${gender}`, shown, {
                    published: shown,
                    total
                })}
            </StatusPill>
        );
    const main: Readonly<Record<UnitGroupStatus['kind'], ReactNode>> = {
        incomplete: <StatusPill tone="warning">{t(`${ROOT}.status.incomplete`)}</StatusPill>,
        repair: <StatusPill tone="warning">{t(`${ROOT}.status.repair`)}</StatusPill>,
        published: publishedPill,
        stored:
            stored === total ? (
                <StatusPill tone="plan">{t(`${ROOT}.status.stored.${gender}`)}</StatusPill>
            ) : null,
        draft: <StatusPill tone="neutral">{t(`${ROOT}.status.draft`)}</StatusPill>
    };
    const showsStoredCount = stored > 0 && (kind !== 'stored' || stored < total);
    return (
        <div className={styles.pills}>
            {main[kind]}
            {shown > 0 && kind !== 'published' ? publishedPill : null}
            {showsStoredCount ? (
                <StatusPill tone="plan">
                    {tPlural(`${ROOT}.status.storedSome.${gender}`, stored)}
                </StatusPill>
            ) : null}
            {inRepair > 0 && kind !== 'repair' ? (
                <StatusPill tone="warning">
                    {t(`${ROOT}.status.repairSome`, undefined, { count: inRepair })}
                </StatusPill>
            ) : null}
        </div>
    );
}

/**
 * The row of one group.
 *
 * @param props - See {@link UnitGroupRowProps}.
 */
export function UnitGroupRow({
    locale,
    accommodationId,
    group,
    words,
    publicationStatus,
    repairUsesPlan,
    hasGroupPages,
    isFirst,
    isLast,
    isBusy,
    isPublishing,
    onMove,
    onPublish
}: UnitGroupRowProps) {
    const { t, tPlural } = createTranslations(locale);
    const status = resolveUnitGroupStatus({ group, publicationStatus });
    const isListingPublished = publicationStatus === 'PUBLISHED';
    const { name, price, currency, saleMode, coverUrl, missing } = group;
    const canPublish = isListingPublished && status.publishableIds.length > 0;

    const isRepairCounted =
        repairUsesPlan && group.units.some((unit) => unit.status === 'PUBLISHED');
    const help =
        status.kind === 'repair'
            ? t(`${ROOT}.status.${isRepairCounted ? 'repairHelpUsesPlan' : 'repairHelp'}`)
            : status.kind === 'stored'
              ? t(`${ROOT}.status.storedHelp`)
              : status.kind === 'draft' && !isListingPublished
                ? t(`${ROOT}.status.withListing`)
                : null;

    const moveButton = (delta: MoveDelta) => {
        const isAtEnd = delta === -1 ? isFirst : isLast;
        const Icon = delta === -1 ? ChevronUpIcon : ChevronDownIcon;
        // `aria-disabled`, not `disabled`: the focus must survive reaching an end of the list.
        const isBlocked = isAtEnd || isBusy;
        return (
            <Button
                variant="ghost"
                size="lg"
                iconOnly
                aria-label={t(
                    `account.ui.repeater.${delta === -1 ? 'moveUp' : 'moveDown'}`,
                    undefined,
                    { item: name }
                )}
                aria-disabled={isBlocked || undefined}
                data-move={`${group.id}:${delta}`}
                onClick={() => {
                    if (!isBlocked) onMove(delta);
                }}
            >
                <Icon
                    size="sm"
                    aria-hidden="true"
                />
            </Button>
        );
    };

    const editLabel = t(`${ROOT}.list.edit`);
    const editName = t(`${ROOT}.list.editNamed`, undefined, { name });
    const editButton = hasGroupPages ? (
        <LinkButton
            key="edit"
            variant="secondary"
            size="lg"
            href={buildUnitGroupUrl({ locale, accommodationId, groupId: group.id })}
            aria-label={editName}
        >
            {editLabel}
        </LinkButton>
    ) : (
        <Button
            key="edit"
            variant="secondary"
            size="lg"
            aria-label={editName}
            disabled
        >
            {editLabel}
        </Button>
    );

    return (
        <ListRow
            rowId={group.id}
            title={name}
            meta={tPlural(`${ROOT}.list.identical.${words.gender}`, status.total)}
            description={describeSize({ group, locale })}
            wrapDescription
            leading={
                <div className={styles.leading}>
                    <div className={styles.moves}>
                        {moveButton(-1)}
                        {moveButton(1)}
                    </div>
                    {coverUrl ? (
                        <img
                            className={styles.cover}
                            src={getMediaUrl(coverUrl, { preset: 'thumbnail' })}
                            alt=""
                            width={72}
                            height={72}
                            loading="lazy"
                        />
                    ) : (
                        <span className={styles.cover}>
                            <ImageIcon
                                size="md"
                                aria-hidden="true"
                            />
                        </span>
                    )}
                </div>
            }
            extra={
                // Takes the focus when the button that published the group goes away.
                <div
                    className={styles.status}
                    tabIndex={-1}
                    data-status={group.id}
                >
                    <StatusPills
                        status={status}
                        gender={words.gender}
                        locale={locale}
                    />
                    {missing.length > 0 ? (
                        <div className={styles.missing}>
                            <p className={styles.help}>{t(`${ROOT}.status.missingTitle`)}</p>
                            <ul className={styles.missingList}>
                                {missing.map((field) => {
                                    const label = t(`${ROOT}.status.missing.${field}`);
                                    return (
                                        <li key={field}>
                                            {hasGroupPages ? (
                                                <a
                                                    className={styles.missingLink}
                                                    href={buildUnitGroupUrl({
                                                        locale,
                                                        accommodationId,
                                                        groupId: group.id,
                                                        field
                                                    })}
                                                >
                                                    {label}
                                                </a>
                                            ) : (
                                                label
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ) : null}
                    {help ? <p className={styles.help}>{help}</p> : null}
                </div>
            }
            trailing={
                price === null ? undefined : (
                    <p className={styles.price}>
                        <strong className={styles.amount}>
                            {formatPrice({
                                amount: price,
                                currency,
                                locale,
                                showDecimals: !Number.isInteger(price)
                            })}
                        </strong>{' '}
                        {t(
                            `accommodations.units.card.${saleMode === 'BED' ? 'perBedAndNight' : 'perNight'}`
                        )}
                    </p>
                )
            }
            actions={
                canPublish
                    ? [
                          <Button
                              key="publish"
                              size="lg"
                              loading={isPublishing}
                              disabled={isBusy && !isPublishing}
                              aria-label={t(`${ROOT}.list.publishNamed`, undefined, { name })}
                              onClick={() => onPublish(status.publishableIds)}
                          >
                              {t(`${ROOT}.list.publish`)}
                          </Button>,
                          editButton
                      ]
                    : [editButton]
            }
        />
    );
}
