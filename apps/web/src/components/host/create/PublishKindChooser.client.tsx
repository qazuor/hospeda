/**
 * @file PublishKindChooser.client.tsx
 * @description The publish form of `/publicar/` (HOS-55 US-1): asks what the
 * owner wants to publish and shows the form of that choice.
 *
 * The question exists only for accounts with the function on. Everybody starts
 * with the common form on screen, usable, and keeps it when the function is off,
 * the visitor is signed out or the read fails, so the question never shows up to
 * be taken back. If the owner was already filling the form in when the answer
 * arrived, it stays, with "one accommodation" chosen.
 *
 * Both forms stay mounted while hidden, so changing the choice loses nothing.
 */

import { BuildingsIcon, HomeIcon, TreeIcon } from '@repo/icons';
import type { AccommodationFamily } from '@repo/schemas';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/account/ui/Button';
import { IconTile } from '@/components/account/ui/IconTile';
import { Radio, RadioGroup } from '@/components/account/ui/Radio';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { CreatePropertyMiniForm } from '../CreatePropertyMiniForm.client';
import styles from './PublishKindChooser.module.css';
import { type CreatedUnitDraft, HOTEL_TYPES, type UnitFamily } from './publish-kind';
import { UnitDraftCreated } from './UnitDraftCreated';
import { UnitListingCreateForm } from './UnitListingCreateForm.client';
import { useAccommodationFamilies } from './use-accommodation-families';

/** Props of {@link PublishKindChooser}. */
export interface PublishKindChooserProps {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** API base URL. */
    readonly apiUrl: string;
    /** Free-trial length in days, read from the live plans by the page. */
    readonly trialDays: number;
}

const KINDS = [
    { value: 'SINGLE', Icon: HomeIcon },
    { value: 'COMPLEX', Icon: TreeIcon },
    { value: 'HOTEL', Icon: BuildingsIcon }
] as const satisfies ReadonlyArray<{ value: AccommodationFamily; Icon: typeof HomeIcon }>;

/**
 * The question and the form of the chosen answer.
 *
 * @param props - See {@link PublishKindChooserProps}
 * @returns The island
 */
export function PublishKindChooser({ locale, apiUrl, trialDays }: PublishKindChooserProps) {
    const { t } = createTranslations(locale);
    const [kind, setKind] = useState<AccommodationFamily | undefined>(undefined);
    const [unitFamily, setUnitFamily] = useState<UnitFamily | undefined>(undefined);
    const [hasContinued, setHasContinued] = useState(false);
    const [isChoiceMissing, setIsChoiceMissing] = useState(false);
    const [created, setCreated] = useState<CreatedUnitDraft | null>(null);

    const firstKindRef = useRef<HTMLInputElement>(null);
    const singleStepRef = useRef<HTMLElement>(null);
    const unitStepRef = useRef<HTMLElement>(null);
    const wasTouchedRef = useRef(false);

    const canChoose = useAccommodationFamilies({
        onEnabled: () => {
            // `activeElement` covers a field focused before this island hydrated.
            const isInUse =
                wasTouchedRef.current ||
                singleStepRef.current?.contains(document.activeElement) === true;
            if (!isInUse) return;
            setKind('SINGLE');
            setHasContinued(true);
        }
    });

    function handleKindChange(value: string): void {
        const next = KINDS.find((option) => option.value === value)?.value;
        if (next === undefined) return;
        setKind(next);
        setIsChoiceMissing(false);
        if (next !== 'SINGLE') setUnitFamily(next);
    }

    function handleContinue(): void {
        // Commit before moving the focus, so the target is on screen and a screen
        // reader finds the error it has to read.
        if (kind === undefined) {
            flushSync(() => setIsChoiceMissing(true));
            firstKindRef.current?.focus();
            return;
        }
        flushSync(() => setHasContinued(true));
        (kind === 'SINGLE' ? singleStepRef : unitStepRef).current?.focus();
    }

    function markTouched(): void {
        wasTouchedRef.current = true;
    }

    if (created) {
        return (
            <UnitDraftCreated
                locale={locale}
                trialDays={trialDays}
                draft={created}
            />
        );
    }

    const isSingleShown = !canChoose || (hasContinued && kind === 'SINGLE');
    const isUnitShown = hasContinued && kind !== 'SINGLE';

    return (
        <div className={canChoose ? styles.root : undefined}>
            {canChoose ? (
                <div className={styles.chooser}>
                    <RadioGroup
                        locale={locale}
                        legend={
                            <span className={styles.question}>
                                {t('accommodation-units.create.question')}
                            </span>
                        }
                        hint={t('accommodation-units.create.help')}
                        error={
                            isChoiceMissing
                                ? t('accommodation-units.create.chooseToContinue')
                                : undefined
                        }
                        value={kind ?? ''}
                        onValueChange={handleKindChange}
                    >
                        <div className={styles.kinds}>
                            {KINDS.map(({ value, Icon }, index) => (
                                <Radio
                                    key={value}
                                    ref={index === 0 ? firstKindRef : undefined}
                                    variant="card"
                                    value={value}
                                    label={
                                        <span className={styles.kindLabel}>
                                            <IconTile size="md">
                                                <Icon
                                                    size="md"
                                                    aria-hidden="true"
                                                />
                                            </IconTile>
                                            <strong>
                                                {t(
                                                    `accommodation-units.create.kinds.${value}.title`
                                                )}
                                            </strong>
                                        </span>
                                    }
                                    description={t(
                                        `accommodation-units.create.kinds.${value}.description`
                                    )}
                                />
                            ))}
                        </div>
                    </RadioGroup>
                    {hasContinued ? null : (
                        <div className="form-actions">
                            <Button
                                variant="accent"
                                size="lg"
                                onClick={handleContinue}
                            >
                                {t('accommodation-units.create.continue')}
                            </Button>
                        </div>
                    )}
                </div>
            ) : null}

            <section
                ref={singleStepRef}
                hidden={!isSingleShown}
                tabIndex={canChoose ? -1 : undefined}
                aria-label={canChoose ? t('accommodation-units.create.form.stepSingle') : undefined}
                className={canChoose ? styles.step : undefined}
                onFocusCapture={markTouched}
                onPointerDownCapture={markTouched}
            >
                <CreatePropertyMiniForm
                    locale={locale}
                    apiUrl={apiUrl}
                    trialDays={trialDays}
                    {...(canChoose ? { excludedTypes: HOTEL_TYPES } : {})}
                />
            </section>

            {unitFamily ? (
                <section
                    ref={unitStepRef}
                    hidden={!isUnitShown}
                    tabIndex={-1}
                    aria-label={t(
                        unitFamily === 'HOTEL'
                            ? 'accommodation-units.create.form.stepHotel'
                            : 'accommodation-units.create.form.stepComplex'
                    )}
                    className={styles.step}
                >
                    <UnitListingCreateForm
                        locale={locale}
                        apiUrl={apiUrl}
                        family={unitFamily}
                        onCreated={setCreated}
                    />
                </section>
            ) : null}
        </div>
    );
}
