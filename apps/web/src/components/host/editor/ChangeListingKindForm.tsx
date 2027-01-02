/**
 * @file ChangeListingKindForm.tsx
 * @description The choice of "change what I chose" (HOS-55 US-1): the cards and
 * short answers of a new listing, the confirmation before units are deleted and
 * the reload once the change is made.
 */

import {
    ACCOMMODATION_TYPES_BY_FAMILY,
    type AccommodationFamily,
    type AccommodationFamilyHttpBody,
    AccommodationFamilyHttpBodySchema,
    type UnitNoun
} from '@repo/schemas';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/account/ui/Button';
import { ConfirmDialog } from '@/components/account/ui/ConfirmDialog';
import { Field } from '@/components/account/ui/Field';
import { Select } from '@/components/account/ui/Select';
import {
    ListingKindCards,
    UnitCountField,
    UnitWhatField
} from '@/components/host/create/listing-kind-fields';
import {
    buildFamilyChange,
    COMPLEX_UNIT_NOUNS,
    type ComplexUnitNoun,
    HOTEL_TYPES
} from '@/components/host/create/publish-kind';
import type { ApiError } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { allowConfirmedUnload, confirmLeavingPage } from '@/lib/forms/leave-confirmation';
import { useZodForm } from '@/lib/forms/use-zod-form';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ChangeListingKind.module.css';
import { readChangeKindFailure } from './change-listing-kind-errors';
import { readUnitWords } from './units/unit-words';

const ID_PREFIX = 'change-kind';
const ROOT = 'accommodation-units.create.change';

/** What the listing is today. */
export interface ListingNow {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /** Absent in a common listing. */
    readonly family?: AccommodationFamily;
    readonly unitNoun?: UnitNoun | null;
    readonly type: string;
}

/** Props of {@link ChangeListingKindForm}. */
export interface ChangeListingKindFormProps extends ListingNow {
    readonly family: AccommodationFamily;
    /** The cards offered, all three by default. */
    readonly offered?: readonly AccommodationFamily[];
    readonly doneHref?: string;
    readonly onCancel: () => void;
    /** The API says the listing was published before. */
    readonly onLocked: () => void;
}

/** A change waiting for the owner to accept losing the units. */
interface PendingDiscard {
    readonly change: AccommodationFamilyHttpBody;
    readonly unitCount: number;
    /** The count is no longer the one the owner was told before. */
    readonly hasChanged: boolean;
}

interface Notice {
    readonly message: string;
    readonly canReload: boolean;
}

/**
 * The form of the change.
 *
 * @param props - See {@link ChangeListingKindFormProps}
 * @returns A `<form>` and its confirmation
 */
export function ChangeListingKindForm({
    locale,
    accommodationId,
    family,
    unitNoun,
    type,
    offered,
    doneHref,
    onCancel,
    onLocked
}: ChangeListingKindFormProps) {
    const { t, tPlural } = createTranslations(locale);
    const singleTypes = ACCOMMODATION_TYPES_BY_FAMILY.SINGLE;

    const [kind, setKind] = useState<AccommodationFamily | undefined>(undefined);
    const [singleType, setSingleType] = useState<string>(
        singleTypes.find((value) => value === type) ?? ''
    );
    const [complexNoun, setComplexNoun] = useState<ComplexUnitNoun | undefined>(
        family === 'COMPLEX' ? COMPLEX_UNIT_NOUNS.find((noun) => noun === unitNoun) : undefined
    );
    const [hotelType, setHotelType] = useState<(typeof HOTEL_TYPES)[number] | undefined>(
        family === 'HOTEL' ? HOTEL_TYPES.find((value) => value === type) : undefined
    );
    const [unitCount, setUnitCount] = useState('');
    const [isChoiceMissing, setIsChoiceMissing] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [discard, setDiscard] = useState<PendingDiscard | null>(null);
    // Synchronous double-submit lock: two submits before a render both read the
    // same `isSubmitting` (HOS-2745). It stays taken once the page is leaving.
    const lockRef = useRef(false);
    const firstKindRef = useRef<HTMLInputElement>(null);
    const lossNoteId = useId();
    // Common areas and empty groups are deleted without the API asking first.
    const losesStructure = family !== 'SINGLE' && kind === 'SINGLE';

    const { fieldErrors, validate, clearError } = useZodForm({
        schema: AccommodationFamilyHttpBodySchema,
        t,
        fieldIdPrefix: ID_PREFIX,
        validationToast: false
    });

    useEffect(() => {
        firstKindRef.current?.focus();
    }, []);

    function send(change: AccommodationFamilyHttpBody) {
        return unitsApi.changeFamily({ accommodationId, change });
    }

    function leave(): void {
        // The owner already accepted losing what was not saved.
        allowConfirmedUnload();
        if (doneHref) window.location.assign(doneHref);
        else window.location.reload();
    }

    function showFailure(error: ApiError, change: AccommodationFamilyHttpBody): void {
        const failure = readChangeKindFailure({ error, t });
        if (failure.kind === 'locked') {
            onLocked();
            return;
        }
        if (failure.kind === 'discard') {
            setDiscard({ change, unitCount: failure.unitCount, hasChanged: false });
            return;
        }
        setNotice(failure);
    }

    /** Runs one attempt with the form locked, unless it ends leaving the page. */
    async function attempt(run: () => Promise<boolean>): Promise<void> {
        lockRef.current = true;
        setIsSubmitting(true);
        setNotice(null);
        let isLeaving = false;
        try {
            isLeaving = await run();
        } catch {
            setNotice({ message: t(`${ROOT}.error.unconfirmed`), canReload: true });
        } finally {
            if (!isLeaving) {
                lockRef.current = false;
                setIsSubmitting(false);
            }
        }
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
        event.preventDefault();
        if (lockRef.current) return;
        if (kind === undefined) {
            flushSync(() => setIsChoiceMissing(true));
            firstKindRef.current?.focus();
            return;
        }
        const parsed = validate(
            buildFamilyChange({
                family: kind,
                singleType: singleType === '' ? undefined : singleType,
                complexNoun,
                hotelType,
                unitCount,
                keepsCount: family !== 'SINGLE'
            })
        );
        if (!parsed.success) return;
        lockRef.current = true;
        // Asked before anything is saved: other sections of the page may hold edits.
        if (!(await confirmLeavingPage())) {
            lockRef.current = false;
            return;
        }
        const change = parsed.data;
        await attempt(async () => {
            const result = await send(change);
            if (result.ok) leave();
            else showFailure(result.error, change);
            return result.ok;
        });
    }

    async function confirmDiscard({ change, unitCount: warned }: PendingDiscard): Promise<void> {
        if (lockRef.current) return;
        await attempt(async () => {
            // Without the confirmation first: other units than the announced ones may be there now.
            let result = await send(change);
            if (!result.ok) {
                const failure = readChangeKindFailure({ error: result.error, t });
                if (failure.kind === 'discard' && failure.unitCount !== warned) {
                    setDiscard({ change, unitCount: failure.unitCount, hasChanged: true });
                    return false;
                }
                if (failure.kind === 'discard') {
                    result = await send({ ...change, confirmDiscard: true });
                }
            }
            setDiscard(null);
            if (result.ok) leave();
            else showFailure(result.error, change);
            return result.ok;
        });
    }

    const words = readUnitWords({ unitNoun: unitNoun ?? 'ROOM', t });
    const unitWords = { noun: words.noun, nouns: words.nouns };
    const discardCount = discard?.unitCount ?? 0;

    return (
        <>
            <form
                className={styles.form}
                noValidate
                aria-label={t(`${ROOT}.title`)}
                onSubmit={(event) => {
                    void handleSubmit(event);
                }}
            >
                <ListingKindCards
                    locale={locale}
                    legend={t(`${ROOT}.title`)}
                    error={
                        isChoiceMissing
                            ? t('accommodation-units.create.chooseToContinue')
                            : undefined
                    }
                    value={kind}
                    offered={offered}
                    firstRef={firstKindRef}
                    onChange={(next) => {
                        setKind(next);
                        setIsChoiceMissing(false);
                        setNotice(null);
                    }}
                />

                {kind === 'SINGLE' ? (
                    <Field
                        label={t(`${ROOT}.singleType`)}
                        locale={locale}
                        idParts={{ prefix: ID_PREFIX, name: 'type' }}
                        error={
                            fieldErrors.type
                                ? t('accommodation-units.create.chooseToContinue')
                                : undefined
                        }
                        required
                    >
                        <Select
                            value={singleType}
                            onChange={(event) => {
                                setSingleType(event.target.value);
                                clearError('type');
                            }}
                        >
                            <option value="">{t(`${ROOT}.singleTypePlaceholder`)}</option>
                            {singleTypes.map((value) => (
                                <option
                                    key={value}
                                    value={value}
                                >
                                    {t(`host.miniForm.types.${value}`)}
                                </option>
                            ))}
                        </Select>
                    </Field>
                ) : null}

                {kind === 'COMPLEX' || kind === 'HOTEL' ? (
                    <>
                        <UnitWhatField
                            locale={locale}
                            idPrefix={ID_PREFIX}
                            family={kind}
                            complexNoun={complexNoun}
                            hotelType={hotelType}
                            hasError={Boolean(
                                kind === 'HOTEL' ? fieldErrors.type : fieldErrors.unitNoun
                            )}
                            onComplexNoun={(noun) => {
                                setComplexNoun(noun);
                                clearError('unitNoun');
                            }}
                            onHotelType={(value) => {
                                setHotelType(value);
                                clearError('type');
                            }}
                        />
                        <UnitCountField
                            locale={locale}
                            idPrefix={ID_PREFIX}
                            family={kind}
                            value={unitCount}
                            error={fieldErrors.plannedUnitCount}
                            hint={family === 'SINGLE' ? undefined : t(`${ROOT}.keepCountHint`)}
                            required={family === 'SINGLE'}
                            onChange={(value) => {
                                setUnitCount(value);
                                clearError('plannedUnitCount');
                            }}
                        />
                    </>
                ) : null}

                {losesStructure ? (
                    <p
                        id={lossNoteId}
                        className={styles.warning}
                    >
                        {t(`${ROOT}.losesStructure`)}
                    </p>
                ) : null}

                {notice ? (
                    <div
                        className="form-error-banner"
                        role="alert"
                    >
                        <p className={styles.notice}>{notice.message}</p>
                        {notice.canReload ? (
                            <Button
                                variant="secondary"
                                onClick={() => window.location.reload()}
                            >
                                {t(`${ROOT}.reload`)}
                            </Button>
                        ) : null}
                    </div>
                ) : null}

                <div className="form-actions">
                    <Button
                        variant="secondary"
                        disabled={isSubmitting}
                        onClick={onCancel}
                    >
                        {t(`${ROOT}.cancel`)}
                    </Button>
                    <Button
                        type="submit"
                        variant="accent"
                        loading={isSubmitting}
                        aria-describedby={losesStructure ? lossNoteId : undefined}
                    >
                        {t(isSubmitting ? `${ROOT}.saving` : `${ROOT}.save`)}
                    </Button>
                </div>
            </form>

            <ConfirmDialog
                open={discard !== null}
                locale={locale}
                title={t(`${ROOT}.discard.title`)}
                description={
                    discard ? (
                        <>
                            {discard.hasChanged ? (
                                <strong
                                    role="alert"
                                    className={styles.countChanged}
                                >
                                    {t(`${ROOT}.discard.countChanged`)}
                                </strong>
                            ) : null}
                            {tPlural(
                                `${ROOT}.discard.description.${words.gender}`,
                                discardCount,
                                unitWords
                            )}
                        </>
                    ) : null
                }
                confirmLabel={tPlural(
                    `${ROOT}.discard.confirm.${words.gender}`,
                    discardCount,
                    unitWords
                )}
                onConfirm={async () => {
                    if (discard) await confirmDiscard(discard);
                }}
                onCancel={() => setDiscard(null)}
            />
        </>
    );
}
