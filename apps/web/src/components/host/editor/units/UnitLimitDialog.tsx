/**
 * @file UnitLimitDialog.tsx
 * @description What the owner reads when the plan has no room for one more published unit (HOS-55):
 * the way to a bigger plan, or hiding another one and publishing this one in the same request.
 */

import type { AccommodationFamily, OwnerUnit } from '@repo/schemas';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Dialog } from '@/components/account/ui/Dialog';
import { Radio, RadioGroup } from '@/components/account/ui/Radio';
import { TextLink } from '@/components/account/ui/TextLink';
import { withLimitAddonOffer } from '@/lib/billing/limit-addon-offer';
import { buildLimitReachedPayloadFromDetails } from '@/lib/billing-limit-error';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import type { ToastAction } from '@/store/toast-store';
import styles from './UnitRows.module.css';
import type { UnitWords } from './unit-words';
import type { PlanLimitHit } from './use-unit-rows';

const ROOT = 'accommodation-units.editor.units.limit';

/** Props of {@link UnitLimitDialog}. */
export interface UnitLimitDialogProps {
    readonly locale: SupportedLocale;
    readonly family: AccommodationFamily;
    readonly words: UnitWords;
    readonly limit: PlanLimitHit;
    readonly isSaving: boolean;
    /** Publishes the unit and hides the other one, together. */
    readonly onSwap: (other: OwnerUnit) => void;
    readonly onCancel: () => void;
}

/**
 * The dialog of a full plan.
 *
 * @param props - See {@link UnitLimitDialogProps}.
 */
export function UnitLimitDialog({
    locale,
    family,
    words,
    limit: { unit, max, details, published, notEnough },
    isSaving,
    onSwap,
    onCancel
}: UnitLimitDialogProps) {
    const { t, tPlural } = createTranslations(locale);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const textId = useId();
    const [chosenId, setChosenId] = useState('');
    const [addon, setAddon] = useState<ToastAction | null>(null);
    const chosen = published.find(({ id }) => id === chosenId);
    const hasPlan = max > 0;

    useEffect(() => {
        if (!hasPlan) return;
        let isCurrent = true;
        void withLimitAddonOffer({
            payload: buildLimitReachedPayloadFromDetails({ details, locale }),
            details,
            locale
        }).then(({ secondaryAction }) => {
            if (isCurrent) setAddon(secondaryAction ?? null);
        });
        return () => {
            isCurrent = false;
        };
    }, [hasPlan, details, locale]);

    return (
        <Dialog
            open
            onOpenChange={(isOpen) => {
                if (!isOpen && !isSaving) onCancel();
            }}
            title={t(`${ROOT}.${hasPlan ? 'title' : 'noPlanTitle'}`)}
            locale={locale}
            size="sm"
            hideCloseButton
            describedBy={textId}
            dismissible={!isSaving}
            claimHistoryEntry={false}
            initialFocus={cancelRef}
            footer={
                <>
                    <Button
                        ref={cancelRef}
                        variant="secondary"
                        size="lg"
                        aria-disabled={isSaving || undefined}
                        onClick={() => {
                            if (!isSaving) onCancel();
                        }}
                    >
                        {t('account.ui.cancel')}
                    </Button>
                    {published.length > 0 ? (
                        <Button
                            size="lg"
                            loading={isSaving}
                            disabled={!chosen}
                            onClick={() => {
                                if (chosen) onSwap(chosen);
                            }}
                        >
                            {t(`${ROOT}.swap`)}
                        </Button>
                    ) : null}
                </>
            }
        >
            <div className={styles.body}>
                <p
                    id={textId}
                    className={styles.text}
                >
                    {hasPlan
                        ? tPlural(`${ROOT}.full.${words.gender}`, max)
                        : t(`${ROOT}.noPlan.${family === 'HOTEL' ? 'HOTEL' : 'COMPLEX'}`)}
                </p>
                {/* Always there, so that what comes into it is announced. */}
                <div aria-live="assertive">
                    {notEnough ? (
                        <p className={styles.strong}>
                            {t(`${ROOT}.notEnough`, undefined, { name: notEnough.name })}
                        </p>
                    ) : null}
                </div>
                <div className={styles.links}>
                    <TextLink
                        className={styles.link}
                        href={buildUrl({ locale, path: PRICING_PAGE_PATH_BY_AUDIENCE.owner })}
                    >
                        {t(`${ROOT}.plans`)}
                    </TextLink>
                    {addon?.href ? (
                        <TextLink
                            className={styles.link}
                            href={addon.href}
                        >
                            {addon.label}
                        </TextLink>
                    ) : null}
                </div>
                {published.length > 0 ? (
                    <RadioGroup
                        locale={locale}
                        legend={t(`${ROOT}.question`, undefined, { name: unit.name })}
                        value={chosenId}
                        onValueChange={setChosenId}
                    >
                        {published.map(({ id, name }) => (
                            <Radio
                                key={id}
                                value={id}
                                label={name}
                            />
                        ))}
                    </RadioGroup>
                ) : null}
            </div>
        </Dialog>
    );
}
