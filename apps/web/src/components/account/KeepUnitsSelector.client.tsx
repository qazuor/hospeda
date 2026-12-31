import type { PlanChangeUnitChoice, UnitNoun } from '@repo/schemas';
import { useEffect, useId, useRef } from 'react';
import type { KeepUnits } from '@/lib/billing/keep-units';
import {
    createTranslations,
    type SupportedLocale,
    type TranslationFn,
    toRegionalLocaleTag
} from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';
import styles from './KeepUnitsSelector.module.css';
import { Button, Checkbox, CheckboxGroup } from './ui';

const ROOT = 'account.subscription.mine.planChange.keepUnits';

/** Props of {@link KeepUnitsSelector}. */
export interface KeepUnitsSelectorProps {
    /** The state of the choice; nothing is drawn while there is no list. */
    readonly keep: KeepUnits;
    readonly locale: SupportedLocale;
    /** The owner may have units: a list that could not be read is said, with a retry. */
    readonly isRequired: boolean;
    /** Nothing can be ticked while the choice is being sent. */
    readonly disabled?: boolean;
    /** Reads the list again; defaults to asking the preview for it. */
    readonly onRetry?: () => void;
}

/**
 * The lists where the owner ticks which units stay published after a downgrade (HOS-55), one per
 * limit that leaves something over. Choosing fewer than the cap, or none, is valid.
 */
export function KeepUnitsSelector({
    keep,
    locale,
    isRequired,
    disabled = false,
    onRetry
}: KeepUnitsSelectorProps) {
    const { t } = createTranslations(locale);
    if (keep.hasFailed && isRequired)
        return (
            <div
                className={styles.root}
                data-testid="keep-units-failed"
            >
                <p role="alert">{t(`${ROOT}.error`)}</p>
                <div>
                    <Button
                        variant="secondary"
                        size="md"
                        onClick={onRetry ?? keep.reload}
                    >
                        {t(`${ROOT}.retry`)}
                    </Button>
                </div>
            </div>
        );
    return keep.list ? (
        <UnitLists
            keep={keep}
            list={keep.list}
            locale={locale}
            disabled={disabled}
        />
    ) : null;
}

/** The titled block; it takes focus when it opens. */
function UnitLists({
    keep,
    list: { choices, effectiveAt },
    locale,
    disabled
}: Pick<KeepUnitsSelectorProps, 'keep' | 'locale'> & {
    readonly list: NonNullable<KeepUnits['list']>;
    readonly disabled: boolean;
}) {
    const { t } = createTranslations(locale);
    const titleId = useId();
    const titleRef = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        // The list may arrive while the owner is already typing: never take them out of a field.
        if (document.activeElement?.matches('input, textarea, select')) return;
        titleRef.current?.focus();
    }, []);
    const date = effectiveAt ? formatNoticeInstant({ iso: effectiveAt, locale }) : null;

    return (
        <section
            aria-labelledby={titleId}
            className={styles.root}
            data-testid="keep-units"
        >
            <h5
                id={titleId}
                ref={titleRef}
                tabIndex={-1}
                className={styles.title}
            >
                {t(`${ROOT}.title`)}
            </h5>
            <p data-testid="keep-units-date">
                {date
                    ? t(`${ROOT}.appliesOn`, undefined, { date })
                    : t(`${ROOT}.appliesOnAuthorization`)}
            </p>
            {choices.map((choice) => (
                <UnitList
                    key={choice.limitKey}
                    choice={choice}
                    chosen={keep.selection[choice.limitKey] ?? []}
                    onChange={keep.change}
                    disabled={disabled}
                    locale={locale}
                    t={t}
                />
            ))}
        </section>
    );
}

/** "Cabañas", or "Cabañas y departamentos" with more than one word. */
function unitWords({
    nouns,
    locale,
    t
}: {
    readonly nouns: readonly UnitNoun[];
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): string {
    const words = nouns.map((noun) => t(`accommodation-units.unit_noun.${noun}.plural`));
    const text = new Intl.ListFormat(toRegionalLocaleTag({ locale }), {
        type: 'conjunction'
    }).format(words);
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One limit: its units, the counter and why the rest cannot be ticked. */
function UnitList({
    choice: { limitKey, targetLimit, units },
    chosen,
    onChange,
    disabled,
    locale,
    t
}: {
    readonly disabled: boolean;
    readonly choice: PlanChangeUnitChoice;
    readonly chosen: readonly string[];
    readonly onChange: KeepUnits['change'];
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}) {
    const reasonId = useId();
    const nouns = [...new Set(units.map(({ unitNoun }) => unitNoun))];
    const isFeminine = nouns.every(
        (noun) => t(`accommodation-units.unit_noun.${noun}.gender`) === 'feminine'
    );
    const agreement = `${ROOT}.${isFeminine ? 'feminine' : 'masculine'}`;
    const isFull = chosen.length >= targetLimit;
    const hasSeveralListings = new Set(units.map(({ listingName }) => listingName)).size > 1;

    return (
        <div
            className={styles.list}
            data-testid={`keep-units-list-${limitKey}`}
        >
            <CheckboxGroup
                legend={unitWords({ nouns, locale, t })}
                locale={locale}
                disabled={disabled}
            >
                {units.map(({ id, name, listingName }) => {
                    const isChecked = chosen.includes(id);
                    const isLocked = isFull && !isChecked;
                    return (
                        <Checkbox
                            key={id}
                            label={name}
                            description={hasSeveralListings ? listingName : undefined}
                            checked={isChecked}
                            disabled={disabled || isLocked}
                            aria-describedby={isLocked ? reasonId : undefined}
                            onChange={() =>
                                onChange({
                                    limitKey,
                                    ids: isChecked
                                        ? chosen.filter((kept) => kept !== id)
                                        : [...chosen, id]
                                })
                            }
                        />
                    );
                })}
            </CheckboxGroup>
            <p
                aria-live="polite"
                className={styles.counter}
                data-testid="keep-units-counter"
            >
                {t(`${ROOT}.counter`, undefined, { chosen: chosen.length, max: targetLimit })}
            </p>
            {isFull && (
                <p
                    id={reasonId}
                    className={styles.note}
                >
                    {t(`${agreement}.atLimit`)}
                </p>
            )}
            <p className={styles.note}>
                {t(`${agreement}.ifNone`)}
                {chosen.length > 0 && !isFull ? ` ${t(`${agreement}.fill`)}` : ''}
            </p>
        </div>
    );
}
