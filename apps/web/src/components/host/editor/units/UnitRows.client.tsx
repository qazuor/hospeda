/**
 * @file UnitRows.client.tsx
 * @description The units of a saved group, for the owner of the complex or hotel (HOS-55): one row
 * for each real one, and the button to add another.
 */

import type { AccommodationFamily, OwnerUnit, UnitNoun } from '@repo/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { ConfirmDialog } from '@/components/account/ui/ConfirmDialog';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { allowConfirmedUnload } from '@/lib/forms/leave-confirmation';
import { useUnsavedChangesGuard } from '@/lib/forms/use-unsaved-changes-guard';
import { hardNavigate } from '@/lib/hard-navigate';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { queueToastForNextPage } from '@/store/toast-store';
import { DeleteUnitDialog } from './DeleteUnitDialog.client';
import { UnitLimitDialog } from './UnitLimitDialog';
import { UnitRow } from './UnitRow';
import styles from './UnitRows.module.css';
import { namePortals, type UnitConnections } from './unit-calendar-links';
import { readUnitWords } from './unit-words';
import { useUnitRows } from './use-unit-rows';

const EDITOR = 'accommodation-units.editor';
const ROOT = `${EDITOR}.units`;

/** Props of {@link UnitRows}. */
export interface UnitRowsProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    readonly unitNoun: UnitNoun;
    readonly groupId: string;
    readonly initialUnits: readonly OwnerUnit[];
    /** The status of the listing: its units are shown only while it is `PUBLISHED`. */
    readonly publicationStatus: string;
    /** Photos of the group are being saved: the page cannot be left now. */
    readonly isPhotoBusy: boolean;
    /** Tells whether something here would be lost by loading the page again. */
    readonly onWorkChange: (hasWork: boolean) => void;
}

/**
 * The card of the units of a group.
 *
 * @param props - See {@link UnitRowsProps}.
 */
export function UnitRows({
    locale,
    accommodationId,
    family,
    unitNoun,
    groupId,
    initialUnits,
    publicationStatus,
    isPhotoBusy,
    onWorkChange
}: UnitRowsProps) {
    const { t, tPlural } = createTranslations(locale);
    const words = readUnitWords({ unitNoun, t });
    const cardRef = useRef<HTMLDivElement>(null);
    /** What takes the focus once it is drawn. */
    const focusRef = useRef<string | null>(null);
    const listUrl = buildUrl({
        locale,
        path: `mi-cuenta/propiedades/${accommodationId}/editar/unidades`
    });
    const rows = useUnitRows({
        locale,
        accommodationId,
        groupId,
        initialUnits,
        initialPublicationStatus: publicationStatus,
        words,
        t,
        focusOn: (selector) => {
            focusRef.current = selector;
        },
        onGroupDeleted: (message) => {
            queueToastForNextPage({ type: 'success', message });
            allowConfirmedUnload();
            hardNavigate({ href: listUrl, replace: true });
        }
    });
    const { units, pending, unconfirmed, limit, deletion, unpublishOffer } = rows;
    const [connections, setConnections] = useState<ReadonlyMap<string, UnitConnections> | null>(
        null
    );

    const calendarReads = useRef(0);
    const readCalendars = useCallback(async (): Promise<void> => {
        calendarReads.current += 1;
        const turn = calendarReads.current;
        const result = await unitsApi.listCalendars({ accommodationId });
        if (turn !== calendarReads.current) return;
        // Without an answer nothing is said about them: an old one could name a portal that left.
        setConnections(
            result.ok
                ? new Map(result.data.units.map((unit) => [unit.unitId, unit.connections]))
                : null
        );
    }, [accommodationId]);
    // Another tab connects and disconnects them too. A deletion names the ones there are now.
    const unitIds = units.map(({ id }) => id).join();
    const isAskingDeletion = deletion !== null;
    // biome-ignore lint/correctness/useExhaustiveDependencies: they tell when to read again
    useEffect(() => {
        void readCalendars();
    }, [readCalendars, unitIds, isAskingDeletion]);

    // It runs after every change: the row that takes the focus may come in a later one.
    useEffect(() => {
        if (focusRef.current === null) return;
        const target = cardRef.current?.querySelector<HTMLElement>(focusRef.current);
        if (!target) return;
        focusRef.current = null;
        target.focus();
    });

    const hasDrafts = units.some(({ id }) => rows.drafts[id] !== undefined);
    const hasWork = hasDrafts || pending !== null;
    useEffect(() => {
        onWorkChange(hasWork);
    }, [onWorkChange, hasWork]);
    useUnsavedChangesGuard({
        isDirty: hasDrafts,
        message: t('account.ui.saveBar.leaveMessage'),
        title: t('common.confirmations.unsavedChanges.title'),
        confirmLabel: t('common.confirmations.unsavedChanges.confirm'),
        cancelLabel: t('common.confirmations.unsavedChanges.cancel'),
        guardsSaves: false,
        locale
    });

    const isBlocked = pending !== null || unconfirmed !== null;
    const isAdding = pending?.kind === 'add';

    return (
        <EditorSection
            locale={locale}
            title={
                units.length > 0
                    ? tPlural(`${EDITOR}.list.identical.${words.gender}`, units.length)
                    : t(`${EDITOR}.list.title.${words.gender}`, undefined, { nouns: words.nouns })
            }
            helpId={sectionHelpId({ vertical: 'accommodation', slug: 'unidades' })}
            subject={{ family, unitNoun }}
        >
            <div
                ref={cardRef}
                className={styles.card}
            >
                <p className={styles.help}>{t(`${ROOT}.help.${words.gender}`)}</p>
                {unconfirmed ? (
                    <Alert
                        tone="danger"
                        locale={locale}
                        action={
                            <Button
                                variant="secondary"
                                size="lg"
                                loading={pending?.kind === 'refresh'}
                                onClick={() => {
                                    void rows.refresh();
                                    void readCalendars();
                                }}
                            >
                                {t(`${ROOT}.refresh`)}
                            </Button>
                        }
                    >
                        {unconfirmed}
                    </Alert>
                ) : null}
                {rows.isGone ? (
                    <Alert
                        tone="warning"
                        locale={locale}
                    >
                        {t(`${ROOT}.gone`)}
                    </Alert>
                ) : (
                    <>
                        <ul
                            className={styles.list}
                            aria-label={t(`${EDITOR}.list.title.${words.gender}`, undefined, {
                                nouns: words.nouns
                            })}
                        >
                            {units.map((unit) => (
                                <UnitRow
                                    key={unit.id}
                                    locale={locale}
                                    unit={unit}
                                    words={words}
                                    rows={rows}
                                    // A unit without a row there has never had a calendar.
                                    connections={connections && (connections.get(unit.id) ?? [])}
                                />
                            ))}
                        </ul>
                        <div className={styles.add}>
                            <Button
                                variant="secondary"
                                size="lg"
                                loading={isAdding}
                                aria-disabled={(isBlocked && !isAdding) || undefined}
                                onClick={({ detail }) => {
                                    // The second tap of a double one, when the first was answered.
                                    if (detail < 2) void rows.add();
                                }}
                            >
                                {t(`${ROOT}.add.${words.gender}`)}
                            </Button>
                            {rows.addError ? (
                                <p
                                    role="alert"
                                    className={styles.error}
                                >
                                    {rows.addError}
                                </p>
                            ) : null}
                        </div>
                    </>
                )}
            </div>

            <DeleteUnitDialog
                locale={locale}
                deletion={deletion}
                words={words}
                portals={namePortals({
                    connections: connections?.get(deletion?.unit.id ?? '') ?? [],
                    t
                })}
                isPhotoBusy={isPhotoBusy}
                isDeleting={pending?.kind === 'delete'}
                onConfirm={() => void rows.confirmDeletion()}
                onCancel={rows.cancelDeletion}
            />
            {limit ? (
                <UnitLimitDialog
                    locale={locale}
                    family={family}
                    words={words}
                    limit={limit}
                    isSaving={pending?.kind === 'status'}
                    onSwap={(other) => void rows.publish(limit.unit, other)}
                    onCancel={rows.closeLimit}
                />
            ) : null}
            <ConfirmDialog
                open={unpublishOffer !== null}
                locale={locale}
                title={t(`${ROOT}.last.title`)}
                description={
                    unpublishOffer
                        ? [
                              t(`${ROOT}.last.${unpublishOffer.action}.${words.gender}`),
                              ...unpublishOffer.notes
                          ].join(' ')
                        : null
                }
                confirmLabel={t(`${ROOT}.last.confirm`)}
                onConfirm={rows.unpublishListing}
                onCancel={rows.closeUnpublishOffer}
            />
        </EditorSection>
    );
}
