/**
 * @file PublishUnitsRefusal.tsx
 * @description What the owner reads when choosing other units does not solve a refused publication
 * (HOS-55): why, and where to go.
 */

import {
    type AccommodationPublishRequirementId,
    publishRequirementsForFamily
} from '@repo/schemas';
import { TextLink } from '@/components/account/ui/TextLink';
import { PaidSignupsPausedNotice } from '@/components/billing/PaidSignupsPausedNotice';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildSubscribeToPublishCopy } from '@/lib/listing/listing-notices';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { joinPublishRequirementLabels } from '@/lib/publish/publish-refusal-text';
import type { FinalUnitPublishRefusal } from '@/lib/publish/unit-publish-refusal';
import type { UnitListing } from '@/lib/publish/unit-publish-selection';
import { buildUrl } from '@/lib/urls';
import styles from './PublishUnitsDialog.module.css';

const LIMIT = 'accommodation-units.editor.units.limit';

/** The page of the editor that solves the first thing missing. */
function resolveMissingPath({
    ids,
    family,
    accommodationId
}: {
    readonly ids: readonly AccommodationPublishRequirementId[];
    readonly family: UnitListing['family'];
    readonly accommodationId: string;
}): string {
    const root = `mi-cuenta/propiedades/${accommodationId}/editar`;
    const isOnlyUnits = publishRequirementsForFamily({ family })
        .filter(({ id }) => ids.includes(id))
        .every(({ editorSectionId }) => editorSectionId === 'units');
    return isOnlyUnits ? `${root}/unidades` : root;
}

/** The link to the plans page. */
export function PlansLink({ locale }: { readonly locale: SupportedLocale }) {
    const { t } = createTranslations(locale);
    return (
        <TextLink
            className={styles.link}
            href={buildUrl({ locale, path: PRICING_PAGE_PATH_BY_AUDIENCE.owner })}
        >
            {t(`${LIMIT}.plans`)}
        </TextLink>
    );
}

/** The link to the units of the listing. */
export function UnitsLink({
    locale,
    accommodationId,
    label
}: {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly label: string;
}) {
    return (
        <TextLink
            className={styles.link}
            href={buildUrl({
                locale,
                path: `mi-cuenta/propiedades/${accommodationId}/editar/unidades`
            })}
        >
            {label}
        </TextLink>
    );
}

/** Props of {@link PublishUnitsRefusal}. */
export interface PublishUnitsRefusalProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: UnitListing['family'];
    readonly refusal: FinalUnitPublishRefusal;
}

/**
 * The explanation of a refusal.
 *
 * @param props - See {@link PublishUnitsRefusalProps}.
 */
export function PublishUnitsRefusal({
    locale,
    accommodationId,
    family,
    refusal
}: PublishUnitsRefusalProps) {
    const { t } = createTranslations(locale);
    switch (refusal.kind) {
        case 'noPlan':
            return (
                <>
                    <p className={styles.text}>{t(`${LIMIT}.noPlan.${family}`)}</p>
                    <PlansLink locale={locale} />
                </>
            );
        case 'subscriptionRequired':
            return (
                <>
                    <p className={styles.text}>
                        {buildSubscribeToPublishCopy({ t, vertical: 'accommodation' }).body}
                    </p>
                    <PlansLink locale={locale} />
                </>
            );
        case 'noPlans':
            return <p className={styles.text}>{t('publish.noPlans.body')}</p>;
        case 'paused':
            return (
                <PaidSignupsPausedNotice
                    locale={locale}
                    variant="firstPublish"
                />
            );
        case 'duplicateLocation':
            return <p className={styles.text}>{t('listing.owner.locationDuplicate.blocked')}</p>;
        case 'missing':
            return (
                <>
                    <p className={styles.text}>
                        {t('host.properties.card.publishMissingRequirementsMessage', undefined, {
                            fields: joinPublishRequirementLabels({ ids: refusal.ids, t })
                        })}
                    </p>
                    <TextLink
                        className={styles.link}
                        href={buildUrl({
                            locale,
                            path: resolveMissingPath({
                                ids: refusal.ids,
                                family,
                                accommodationId
                            })
                        })}
                    >
                        {t('publish.units.complete')}
                    </TextLink>
                </>
            );
    }
}

/** The title of the dialog for a refusal, or `null` to keep its own. */
export function resolveRefusalTitle({
    refusal,
    t
}: {
    readonly refusal: FinalUnitPublishRefusal;
    readonly t: ReturnType<typeof createTranslations>['t'];
}): string | null {
    switch (refusal.kind) {
        case 'noPlan':
            return t(`${LIMIT}.noPlanTitle`);
        case 'subscriptionRequired':
            return buildSubscribeToPublishCopy({ t, vertical: 'accommodation' }).title;
        case 'noPlans':
            return t('publish.noPlans.title');
        case 'missing':
            return t('publish.units.none.title');
        default:
            return null;
    }
}
