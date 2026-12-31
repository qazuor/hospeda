/**
 * @file UnitRow.tsx
 * @description One unit in the page of its group (HOS-55): its name, its status, its calendars and
 * what the owner can do with it.
 */

import type { OwnerUnit } from '@repo/schemas';
import { useId } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { StatusPill } from '@/components/account/ui/StatusPill';
import { Switch } from '@/components/account/ui/Switch';
import { TextInput } from '@/components/account/ui/TextInput';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './UnitRows.module.css';
import { describeConnections, type UnitConnections } from './unit-calendar-links';
import type { UnitWords } from './unit-words';
import type { UnitRowsState } from './use-unit-rows';

const EDITOR = 'accommodation-units.editor';
const ROOT = `${EDITOR}.units`;

/** The most a name can have, as the API takes it. */
const NAME_LENGTH = 60;

/** Props of {@link UnitRow}. */
export interface UnitRowProps {
    readonly locale: SupportedLocale;
    readonly unit: OwnerUnit;
    readonly words: UnitWords;
    readonly rows: UnitRowsState;
    /** The calendars of the unit. `null` when they could not be read: then nothing is said. */
    readonly connections: UnitConnections | null;
}

/**
 * The row of one unit.
 *
 * @param props - See {@link UnitRowProps}.
 */
export function UnitRow({ locale, unit, words, rows, connections }: UnitRowProps) {
    const { t } = createTranslations(locale);
    const repairId = useId();
    const { id, name, status, outOfService } = unit;
    const { gender } = words;
    const isListingPublished = rows.publicationStatus === 'PUBLISHED';
    const isPublished = status === 'PUBLISHED';
    const draft = rows.drafts[id];
    const error = rows.errors[id];

    const isRunning = (kind: string): boolean =>
        rows.pending?.kind === kind && rows.pending.unitId === id;
    // `aria-disabled`, not `disabled`: the focus must survive the change of another row.
    const isBlocked = rows.pending !== null || rows.unconfirmed !== null;
    const guard = (kind: string) => ({
        loading: isRunning(kind),
        'aria-disabled': (isBlocked && !isRunning(kind)) || undefined
    });

    const help = outOfService
        ? t(
              `${EDITOR}.status.${isPublished && isListingPublished ? 'repairHelpUsesPlan' : 'repairHelp'}`
          )
        : status === 'STORED'
          ? t(`${EDITOR}.status.storedHelp`)
          : isListingPublished
            ? null
            : t(`${EDITOR}.status.withListing`);

    return (
        <li
            className={styles.row}
            tabIndex={-1}
            aria-label={name}
            data-unit={id}
        >
            <form
                className={styles.name}
                noValidate
                onSubmit={(event) => {
                    event.preventDefault();
                    void rows.saveName(unit);
                }}
            >
                <Field
                    className={styles.nameField}
                    locale={locale}
                    idParts={{ prefix: 'unit', name: id }}
                    label={
                        <>
                            {t(`${ROOT}.name.${gender}`)}
                            <span className={styles.visuallyHidden}> {name}</span>
                        </>
                    }
                    error={rows.nameErrors[id]}
                >
                    <TextInput
                        autoComplete="off"
                        maxLength={NAME_LENGTH}
                        value={draft ?? name}
                        data-unit-name={id}
                        onChange={({ target }) => rows.typeName({ unit, name: target.value })}
                    />
                </Field>
                {draft === undefined ? null : (
                    <div className={styles.actions}>
                        <Button
                            type="submit"
                            size="lg"
                            aria-label={t(`${ROOT}.saveNameOf`, undefined, { name })}
                            {...guard('name')}
                        >
                            {t(`${ROOT}.saveName`)}
                        </Button>
                        <Button
                            variant="ghost"
                            size="lg"
                            aria-label={t(`${ROOT}.cancelNameOf`, undefined, { name })}
                            aria-disabled={isRunning('name') || undefined}
                            onClick={() => {
                                if (!isRunning('name')) rows.resetName(unit);
                            }}
                        >
                            {t('account.ui.cancel')}
                        </Button>
                    </div>
                )}
            </form>

            <div className={styles.facts}>
                <div className={styles.pills}>
                    {outOfService ? (
                        <StatusPill tone="warning">{t(`${EDITOR}.status.repair`)}</StatusPill>
                    ) : null}
                    {status === 'STORED' ? (
                        <StatusPill tone="plan">
                            {t(`${EDITOR}.status.stored.${gender}`)}
                        </StatusPill>
                    ) : isPublished && isListingPublished ? (
                        outOfService ? null : (
                            <StatusPill tone="success">
                                {t(`${EDITOR}.status.published.${gender}`)}
                            </StatusPill>
                        )
                    ) : outOfService ? null : (
                        <StatusPill tone="neutral">{t(`${EDITOR}.status.draft`)}</StatusPill>
                    )}
                </div>
                {help ? <p className={styles.help}>{help}</p> : null}
                {connections === null
                    ? null
                    : describeConnections({ connections, gender, locale, t }).map((line) => (
                          <p
                              key={line}
                              className={styles.help}
                          >
                              {line}
                          </p>
                      ))}
            </div>

            <div className={styles.controls}>
                <div className={styles.repair}>
                    <span
                        id={repairId}
                        className={styles.repairLabel}
                    >
                        {t(`${ROOT}.repair`)}
                        <span className={styles.visuallyHidden}> {name}</span>
                    </span>
                    <Switch
                        aria-labelledby={repairId}
                        checked={outOfService}
                        busy={isBlocked}
                        onCheckedChange={(isInRepair) => void rows.setRepair(unit, isInRepair)}
                    />
                </div>
                <div className={styles.actions}>
                    {isListingPublished ? (
                        <Button
                            variant="secondary"
                            size="lg"
                            aria-label={
                                isPublished
                                    ? t(`${ROOT}.hideOf`, undefined, { name })
                                    : t(`${EDITOR}.list.publishNamed`, undefined, { name })
                            }
                            {...guard('visibility')}
                            onClick={() =>
                                void (isPublished ? rows.hide(unit) : rows.publish(unit))
                            }
                        >
                            {isPublished ? t(`${ROOT}.hide`) : t(`${EDITOR}.list.publish`)}
                        </Button>
                    ) : null}
                    <Button
                        variant="danger-ghost"
                        size="lg"
                        aria-label={t(`${ROOT}.delete.actionOf`, undefined, { name })}
                        {...guard('delete')}
                        onClick={() => rows.askDeletion(unit)}
                    >
                        {t(`${ROOT}.delete.action`)}
                    </Button>
                </div>
            </div>
            {error ? (
                <p
                    role="alert"
                    className={styles.error}
                >
                    {error}
                </p>
            ) : null}
        </li>
    );
}
