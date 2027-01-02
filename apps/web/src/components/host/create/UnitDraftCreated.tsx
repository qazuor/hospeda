/**
 * @file UnitDraftCreated.tsx
 * @description "Draft created": what comes after creating a complex or hotel
 * (HOS-55 US-1), with the link to load its units.
 */

import { PublicationStatusEnum } from '@repo/schemas';
import { useEffect, useRef } from 'react';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { ChangeListingKind } from '@/components/host/editor/ChangeListingKind.client';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { usePublishTrialEligibility } from '../use-publish-trial-eligibility';
import styles from './PublishKindChooser.module.css';
import { buildUnitsEditorUrl, type CreatedUnitDraft } from './publish-kind';

/** Props of {@link UnitDraftCreated}. */
export interface UnitDraftCreatedProps {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** Free-trial length in days. */
    readonly trialDays: number;
    /** The draft that was created. */
    readonly draft: CreatedUnitDraft;
}

/**
 * The three steps that follow and the way to the first one. The trial is
 * promised only to an owner who would get it (HOS-2747).
 *
 * @param props - See {@link UnitDraftCreatedProps}
 * @returns The screen; it takes the focus when it appears
 */
export function UnitDraftCreated({ locale, trialDays, draft }: UnitDraftCreatedProps) {
    const { t, tPlural } = createTranslations(locale);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const hasTrial = usePublishTrialEligibility() && trialDays > 0;

    useEffect(() => {
        titleRef.current?.focus();
    }, []);

    return (
        <div className="form form--card">
            <div>
                <p className={styles.eyebrow}>{t('accommodation-units.create.done.eyebrow')}</p>
                <h2
                    ref={titleRef}
                    tabIndex={-1}
                    className={styles.doneTitle}
                >
                    {draft.name}
                </h2>
            </div>
            <ol className={styles.steps}>
                <li>
                    <strong>
                        {t(
                            draft.unitNoun === 'ROOM'
                                ? 'accommodation-units.create.done.loadRoomsTitle'
                                : 'accommodation-units.create.done.loadUnitsTitle'
                        )}
                    </strong>
                    {t('accommodation-units.create.done.loadBody')}
                </li>
                <li>
                    <strong>
                        {hasTrial
                            ? tPlural('accommodation-units.create.done.trialTitle', trialDays, {
                                  trialDays
                              })
                            : t('accommodation-units.create.done.publishTitle')}
                    </strong>
                    {t(
                        hasTrial
                            ? 'accommodation-units.create.done.trialBody'
                            : 'accommodation-units.create.done.publishBody'
                    )}
                </li>
                <li>
                    <strong>{t('accommodation-units.create.done.planTitle')}</strong>
                    {t('accommodation-units.create.done.planBody')}
                </li>
            </ol>
            <div className="form-actions">
                <LinkButton
                    variant="accent"
                    size="lg"
                    href={buildUnitsEditorUrl({ locale, accommodationId: draft.accommodationId })}
                >
                    {t(`accommodation-units.create.done.load.${draft.unitNoun}`)}
                </LinkButton>
            </div>
            <ChangeListingKind
                locale={locale}
                accommodationId={draft.accommodationId}
                family={draft.family}
                unitNoun={draft.unitNoun}
                type={draft.type}
                publicationStatus={PublicationStatusEnum.DRAFT}
                // This screen is gone after a reload: the listing's editor shows the result.
                doneHref={buildUrl({
                    locale,
                    path: `mi-cuenta/propiedades/${draft.accommodationId}/editar/datos`
                })}
            />
        </div>
    );
}
