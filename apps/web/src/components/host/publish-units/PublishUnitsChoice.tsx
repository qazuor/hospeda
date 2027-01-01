/**
 * @file PublishUnitsChoice.tsx
 * @description The units that can go out with the publication of a complex or hotel, how many fit in
 * the plan and what the others lack (HOS-55).
 */

import { useId } from 'react';
import { Checkbox, CheckboxGroup } from '@/components/account/ui/Checkbox';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import {
    countUnitRoom,
    doAllUnitsFit,
    hasUnitInService,
    type PublishableUnit,
    type UnitListing,
    type UnitPublishOptions
} from '@/lib/publish/unit-publish-selection';
import { joinList } from '@/lib/units/unit-beds';
import { nameMissingFields } from '../editor/units/unit-refusal-text';
import styles from './PublishUnitsDialog.module.css';
import { PlansLink, UnitsLink } from './PublishUnitsRefusal';

const ROOT = 'publish.units';
const EDITOR = 'accommodation-units.editor';
const KEEP = 'account.subscription.mine.planChange.keepUnits';

/** Props of {@link PublishUnitsChoice}. */
export interface PublishUnitsChoiceProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly words: UnitListing['words'];
    readonly options: UnitPublishOptions;
    readonly chosen: readonly string[];
    /** Whether the units that started marked are the ones of the last publication. */
    readonly isRepublication: boolean;
    readonly isBusy: boolean;
    readonly onToggle: (unitId: string) => void;
}

/**
 * The list of units with the room there is for them.
 *
 * @param props - See {@link PublishUnitsChoiceProps}.
 */
export function PublishUnitsChoice(props: PublishUnitsChoiceProps) {
    const { locale, words, options } = props;
    const { t, tPlural } = createTranslations(locale);
    if (!hasUnitInService(options)) {
        return (
            <>
                <p className={styles.text}>
                    {options.units.length > 0
                        ? tPlural(`${ROOT}.inRepair.${words.gender}`, options.units.length, {
                              noun: words.noun,
                              nouns: words.nouns
                          })
                        : t(`${ROOT}.none.${words.gender}`, undefined, { noun: words.noun })}
                </p>
                <PendingGroups {...props} />
            </>
        );
    }
    if (countUnitRoom(options) === 0) {
        return (
            <>
                <p className={styles.text}>
                    {tPlural(`${EDITOR}.units.limit.full.${words.gender}`, options.plan?.max ?? 0)}
                </p>
                <PlansLink locale={locale} />
            </>
        );
    }
    return (
        <>
            <Intro {...props} />
            <UnitCheckboxes {...props} />
            {options.pending.length > 0 ? <PendingGroups {...props} /> : null}
        </>
    );
}

/** What the marks mean: how many fit, and why some are already there. */
function Intro({ locale, words, options, isRepublication }: PublishUnitsChoiceProps) {
    const { t, tPlural } = createTranslations(locale);
    const { gender, noun, nouns } = words;
    const { plan, units } = options;
    const room = countUnitRoom(options);
    const areAllIn = doAllUnitsFit(options);
    return (
        <>
            {plan && room !== null && !areAllIn ? (
                <p className={styles.text}>
                    {tPlural(
                        `${ROOT}.${plan.used > 0 ? 'chooseShared' : 'choose'}.${gender}`,
                        room,
                        {
                            noun,
                            nouns,
                            max: plan.max,
                            used: plan.used
                        }
                    )}
                </p>
            ) : null}
            {isRepublication ? (
                <p className={styles.text}>{t(`${ROOT}.previous.${gender}`)}</p>
            ) : null}
            {areAllIn && !isRepublication ? (
                <p className={styles.text}>{tPlural(`${ROOT}.all.${gender}`, units.length)}</p>
            ) : null}
        </>
    );
}

/** One checkbox per unit. With the plan full, the ones left out wait for a place. */
function UnitCheckboxes({
    locale,
    words,
    options,
    chosen,
    isBusy,
    onToggle
}: PublishUnitsChoiceProps) {
    const { t } = createTranslations(locale);
    const reasonId = useId();
    const room = countUnitRoom(options);
    const hasCounter = room !== null && !doAllUnitsFit(options);
    const isFull = room !== null && hasCounter && chosen.length >= room;
    const hasSeveralGroups = new Set(options.units.map(({ groupName }) => groupName)).size > 1;

    function describe({ groupName, outOfService, status }: PublishableUnit): string | undefined {
        const facts = [
            hasSeveralGroups ? groupName : null,
            outOfService ? t(`${EDITOR}.units.repair`) : null,
            status === 'STORED' ? t(`${EDITOR}.status.stored.${words.gender}`) : null
        ].filter((fact) => fact !== null);
        return facts.length > 0 ? facts.join(' · ') : undefined;
    }

    return (
        <div className={styles.pending}>
            <CheckboxGroup
                legend={t(`${ROOT}.legend`, undefined, { nouns: words.nouns })}
                locale={locale}
            >
                {options.units.map((unit) => {
                    const isChecked = chosen.includes(unit.id);
                    const isLocked = isFull && !isChecked;
                    return (
                        <Checkbox
                            key={unit.id}
                            label={unit.name}
                            description={describe(unit)}
                            checked={isChecked}
                            disabled={isBusy || isLocked}
                            aria-describedby={isLocked ? reasonId : undefined}
                            onChange={() => onToggle(unit.id)}
                        />
                    );
                })}
            </CheckboxGroup>
            {hasCounter ? (
                <p
                    aria-live="polite"
                    className={styles.strong}
                    data-testid="publish-units-counter"
                >
                    {t(`${KEEP}.counter`, undefined, { chosen: chosen.length, max: room })}
                </p>
            ) : null}
            {isFull ? (
                <p
                    id={reasonId}
                    className={styles.note}
                >
                    {t(`${KEEP}.${words.gender}.atLimit`)}
                </p>
            ) : null}
        </div>
    );
}

/** The groups that cannot go out yet, with what each one lacks. */
function PendingGroups({ locale, accommodationId, options }: PublishUnitsChoiceProps) {
    const { t } = createTranslations(locale);
    const { pending } = options;
    return (
        <div className={styles.pending}>
            {pending.length > 0 ? (
                <>
                    <p className={styles.note}>
                        {t(`${ROOT}.${hasUnitInService(options) ? 'pending' : 'pendingOnly'}`)}
                    </p>
                    <ul>
                        {pending.map(({ id, name, missing }) => (
                            <li key={id}>
                                {t(`${ROOT}.notice.missing`, undefined, {
                                    names: name,
                                    fields: joinList({
                                        items: nameMissingFields({ missing, t }),
                                        locale
                                    })
                                })}
                            </li>
                        ))}
                    </ul>
                </>
            ) : null}
            <UnitsLink
                locale={locale}
                accommodationId={accommodationId}
                label={t(`${ROOT}.${pending.length > 0 ? 'complete' : 'seeUnits'}`)}
            />
        </div>
    );
}
