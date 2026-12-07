/**
 * @file ListingHubPublish.client.tsx
 * @description The «Publicar» action next to the listing hub's completeness
 * meter (HOS-2919). The meter says "tu ficha tiene todo lo necesario para
 * publicarse"; this is the button that follows through, so an owner no longer
 * has to find the draft card in «Mis locales».
 *
 * It is the SAME `PublishButton` the owner card mounts: same endpoint, same
 * server-derived affordance gating (trial, quota, plan), same confirmation. It
 * only wires that button's copy.
 */

import type { JSX } from 'react';
import { PublishButton } from '@/components/host/PublishButton.client';
import type { PublishVerticalSlug } from '@/lib/api/endpoints-protected';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildListingQrPagePath } from '@/lib/listing/listing-qr-page';
import {
    PUBLISH_CHOOSE_PLAN_KEY,
    PUBLISH_CONFIRM_TITLE_KEY,
    REPUBLISH_CONFIRM_TITLE_KEY
} from '@/lib/publish/publish-copy-keys';
import type { PublishAffordance } from '@/lib/publish/subscribe-button';
import { buildUrl } from '@/lib/urls';

/** Props for {@link ListingHubPublish}. */
export interface ListingHubPublishProps {
    readonly listingId: string;
    readonly vertical: PublishVerticalSlug;
    readonly locale: SupportedLocale;
    /** What the server would do if this owner published right now. */
    readonly affordance: PublishAffordance;
    /** `true` for a listing the system took down for billing («Publicar de nuevo»). */
    readonly republish?: boolean;
}

/**
 * Renders the publish / republish button of the listing hub.
 */
export function ListingHubPublish({
    listingId,
    vertical,
    locale,
    affordance,
    republish = false
}: ListingHubPublishProps): JSX.Element {
    const { t, tPlural } = createTranslations(locale);
    const trialDays = affordance.trialDays ?? 0;
    const qrPageUrl = buildUrl({ locale, path: buildListingQrPagePath({ vertical, listingId }) });

    return (
        <PublishButton
            listingId={listingId}
            vertical={vertical}
            locale={locale}
            label={
                republish
                    ? t('host.properties.card.actions.republish', 'Publicar de nuevo')
                    : t('host.properties.card.actions.publish', 'Publicar')
            }
            confirmTitle={t(
                republish
                    ? REPUBLISH_CONFIRM_TITLE_KEY[vertical]
                    : PUBLISH_CONFIRM_TITLE_KEY[vertical]
            )}
            confirmNote={
                republish
                    ? t(
                          'host.properties.card.actions.republishConfirmNote',
                          'Vuelve a aparecer en el sitio, visible para los turistas.'
                      )
                    : t(
                          'host.properties.card.actions.publishConfirmNote',
                          'Va a aparecer en el sitio, visible para los turistas.'
                      )
            }
            confirmTrialNote={tPlural(
                'host.properties.card.actions.publishConfirmTrialNote',
                trialDays,
                { trialDays }
            )}
            confirmYes={t('host.properties.card.actions.publishYes', 'Sí, publicar')}
            confirmNo={t('host.properties.card.actions.confirmNo', 'Cancelar')}
            errorText={t(
                'host.properties.card.publishError',
                'No se pudo publicar. Intentá de nuevo.'
            )}
            subscriptionRequiredMessage={t(
                'host.properties.card.publishSubscriptionRequiredMessage',
                'Necesitás un plan activo para publicar.'
            )}
            subscriptionRequiredCta={t(
                'host.properties.card.publishSubscriptionRequiredCta',
                'Ver planes'
            )}
            missingRequirementsMessage={t(
                'listing.owner.publish.missingRequirements',
                'No se pudo publicar porque faltan datos.'
            )}
            missingRequirementsCta={t(
                'host.properties.card.publishMissingRequirementsCta',
                'Completar en el editor'
            )}
            affordance={affordance}
            checkFailedText={t('host.properties.card.publishCheckFailed')}
            choosePlanLabel={t(PUBLISH_CHOOSE_PLAN_KEY[vertical])}
            qrNotice={
                republish
                    ? undefined
                    : {
                          message: t('listing.owner.qrPage.noticeMessage'),
                          actionLabel: t('listing.owner.qrPage.noticeAction'),
                          href: qrPageUrl
                      }
            }
        />
    );
}
