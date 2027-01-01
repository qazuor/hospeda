/**
 * @file PublishUnitsDialog.client.tsx
 * @description The confirmation to publish a complex or hotel (HOS-55): it shows which units go out,
 * lets the owner choose when they do not all fit, and tells what to do about each refusal.
 */

import { useEffect, useRef } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Dialog } from '@/components/account/ui/Dialog';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import {
    countUnitRoom,
    hasUnitInService,
    type UnitListing,
    type UnitPublishOptions
} from '@/lib/publish/unit-publish-selection';
import { joinList } from '@/lib/units/unit-beds';
import { PublishUnitsChoice } from './PublishUnitsChoice';
import styles from './PublishUnitsDialog.module.css';
import { PublishUnitsRefusal, resolveRefusalTitle, UnitsLink } from './PublishUnitsRefusal';
import { type UnitPublicationView, useUnitPublication } from './use-unit-publication';

const ROOT = 'publish.units';

/** Props of {@link PublishUnitsDialog}. */
export interface PublishUnitsDialogProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly unitListing: UnitListing;
    /** Whether publishing starts the free trial. */
    readonly startsTrial: boolean;
    /** The question, already translated, like the two labels. */
    readonly title: string;
    /** What publishing means, before the units. */
    readonly notes: readonly string[];
    readonly confirmLabel: string;
    readonly cancelLabel: string;
    /** It is published: the caller leaves or reloads the page. */
    readonly onPublished: () => void;
    readonly onClose: () => void;
    /**
     * Another listing has the address. The dialog closes and the caller tells it; without this, the
     * dialog tells it.
     */
    readonly onDuplicateLocation?: () => void;
}

/** The title that goes with what the dialog shows, or the question. */
function resolveTitle({
    view,
    options,
    question,
    t
}: {
    readonly view: UnitPublicationView;
    readonly options: UnitPublishOptions | null;
    readonly question: string;
    readonly t: ReturnType<typeof createTranslations>['t'];
}): string {
    if (view.kind === 'unconfirmed') return t(`${ROOT}.unconfirmed.title`);
    if (view.kind === 'publishedElsewhere') return t(`${ROOT}.elsewhere.title`);
    if (view.kind === 'refused') {
        return resolveRefusalTitle({ refusal: view.refusal, t }) ?? question;
    }
    if (view.kind !== 'choosing' || !options) return question;
    if (!hasUnitInService(options)) return t(`${ROOT}.none.title`);
    return countUnitRoom(options) === 0
        ? t('accommodation-units.editor.units.limit.title')
        : question;
}

/**
 * The dialog that publishes a complex or hotel. Mount it to open it.
 *
 * @param props - See {@link PublishUnitsDialogProps}.
 */
export function PublishUnitsDialog({
    locale,
    accommodationId,
    unitListing,
    startsTrial,
    title,
    notes,
    confirmLabel,
    cancelLabel,
    onPublished,
    onClose,
    onDuplicateLocation
}: PublishUnitsDialogProps) {
    const { t } = createTranslations(locale);
    const contentRef = useRef<HTMLDivElement>(null);
    const { view, options, chosen, isRepublication, notice, isBusy, load, publish, check, toggle } =
        useUnitPublication({ locale, accommodationId, unitListing, startsTrial, t, onPublished });
    const canPublish =
        view.kind === 'choosing' &&
        options !== null &&
        hasUnitInService(options) &&
        countUnitRoom(options) !== 0;
    // While the units are read for the first time there is nothing to lose: the owner may leave.
    const isSending = isBusy && view.kind !== 'loading' && view.kind !== 'loadFailed';
    const isDuplicate = view.kind === 'refused' && view.refusal.kind === 'duplicateLocation';

    useEffect(() => {
        if (isDuplicate) onDuplicateLocation?.();
    }, [isDuplicate, onDuplicateLocation]);

    // The button that was pressed may be gone: the focus stays in the dialog, on what it tells now.
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what is shown changes
    useEffect(() => {
        if (document.activeElement === document.body) contentRef.current?.focus();
    }, [view.kind, canPublish]);

    return (
        <Dialog
            open
            onOpenChange={(isOpen) => {
                if (!isOpen && !isSending) onClose();
            }}
            title={resolveTitle({ view, options, question: title, t })}
            locale={locale}
            size="sm"
            hideCloseButton
            dismissible={!isSending}
            claimHistoryEntry={false}
            footer={
                <>
                    <Button
                        variant="secondary"
                        size="lg"
                        aria-disabled={isSending || undefined}
                        onClick={() => {
                            if (!isSending) onClose();
                        }}
                    >
                        {canPublish ? cancelLabel : t('common.close')}
                    </Button>
                    {canPublish ? (
                        <Button
                            size="lg"
                            loading={isBusy}
                            onClick={() => void publish()}
                        >
                            {confirmLabel}
                        </Button>
                    ) : null}
                    {view.kind === 'loadFailed' ? (
                        <Button
                            size="lg"
                            loading={isBusy}
                            onClick={() => void load()}
                        >
                            {t('common.retry')}
                        </Button>
                    ) : null}
                    {view.kind === 'unconfirmed' ? (
                        <Button
                            size="lg"
                            loading={isBusy}
                            onClick={() => void check()}
                        >
                            {t(`${ROOT}.unconfirmed.check`)}
                        </Button>
                    ) : null}
                </>
            }
        >
            <div
                ref={contentRef}
                tabIndex={-1}
                className={styles.body}
            >
                {view.kind === 'loading' ? (
                    <p
                        role="status"
                        className={styles.text}
                    >
                        {t('common.loading')}
                    </p>
                ) : null}
                {view.kind === 'loadFailed' ? (
                    <p
                        role="alert"
                        className={styles.error}
                    >
                        {t(`${ROOT}.loadError`)}
                    </p>
                ) : null}
                {view.kind === 'unconfirmed' ? (
                    <p className={styles.text}>{t(`${ROOT}.unconfirmed.body`)}</p>
                ) : null}
                {view.kind === 'listingChanged' ? (
                    <p className={styles.text}>{t(`${ROOT}.listingChanged`)}</p>
                ) : null}
                {view.kind === 'publishedElsewhere' ? (
                    <>
                        <p className={styles.text}>{t(`${ROOT}.elsewhere.body`)}</p>
                        {view.names.length > 0 ? (
                            <p className={styles.text}>
                                {t(`${ROOT}.elsewhere.names`, undefined, {
                                    names: joinList({ items: view.names, locale })
                                })}
                            </p>
                        ) : null}
                        <UnitsLink
                            locale={locale}
                            accommodationId={accommodationId}
                            label={t(`${ROOT}.seeUnits`)}
                        />
                    </>
                ) : null}
                {view.kind === 'refused' ? (
                    <PublishUnitsRefusal
                        locale={locale}
                        accommodationId={accommodationId}
                        family={unitListing.family}
                        refusal={view.refusal}
                    />
                ) : null}
                {view.kind === 'choosing' && options ? (
                    <>
                        {canPublish
                            ? notes.map((note) => (
                                  <p
                                      key={note}
                                      className={styles.note}
                                  >
                                      {note}
                                  </p>
                              ))
                            : null}
                        <PublishUnitsChoice
                            locale={locale}
                            accommodationId={accommodationId}
                            words={unitListing.words}
                            options={options}
                            chosen={chosen}
                            isRepublication={isRepublication}
                            isBusy={isBusy}
                            onToggle={toggle}
                        />
                    </>
                ) : null}
                {/* Always there, so that what comes into it is announced. */}
                <div aria-live="assertive">
                    {notice ? (
                        <p
                            key={notice.id}
                            className={styles.error}
                        >
                            {notice.text}
                        </p>
                    ) : null}
                </div>
            </div>
        </Dialog>
    );
}
