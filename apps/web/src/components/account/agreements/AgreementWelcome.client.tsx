import { PORTAL_ROUTE_TEMPLATES } from '@repo/portal-routes';
import { useEffect, useRef } from 'react';
import { agreementsApi } from '@/lib/api/endpoints-protected-agreements';
import type { AgreedPlanEntry } from '@/lib/billing/agreed-plan-view';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './AgreedPlanCard.module.css';

type Welcome = NonNullable<AgreedPlanEntry['welcome']>;
type ListingVertical = 'accommodation' | 'venue' | 'experience';

const CREATE_PATHS: Record<ListingVertical, string> = {
    accommodation: PORTAL_ROUTE_TEMPLATES.createAccommodation,
    venue: PORTAL_ROUTE_TEMPLATES.createVenue,
    experience: PORTAL_ROUTE_TEMPLATES.createExperience
};

/** The editor hub of one listing of the owner. */
function editorPath(vertical: string, listingId: string): string {
    return vertical === 'accommodation'
        ? PORTAL_ROUTE_TEMPLATES.accommodationEditorHub.replace('[id]', listingId)
        : PORTAL_ROUTE_TEMPLATES.listingEditorHub
              .replace('[vertical]', vertical)
              .replace('[id]', listingId);
}

/** Where one next action leads and which copy it carries. */
function actionTarget(action: Welcome['nextActions'][number]) {
    if (action.kind === 'USE_SERVICE')
        return { key: 'tourist', path: PORTAL_ROUTE_TEMPLATES.accountHome };
    if (action.kind === 'PARTNER_PROFILE')
        return { key: 'partner', path: PORTAL_ROUTE_TEMPLATES.partnerPanel };
    if (action.kind === 'COMPLETE_LISTING' && action.listingId)
        return { key: 'complete', path: editorPath(action.vertical, action.listingId) };
    return { key: 'add', path: CREATE_PATHS[action.vertical as ListingVertical] };
}

/**
 * The activated package (US-20). It is highlighted until acknowledged, and the acknowledgement is
 * sent only once this block has rendered: a read that failed never renders it.
 */
export function AgreementWelcome({
    entry,
    locale,
    readOnly = false
}: {
    readonly entry: AgreedPlanEntry;
    readonly locale: SupportedLocale;
    readonly readOnly?: boolean;
}) {
    const t = createT(locale);
    const welcome = entry.welcome;
    const acknowledged = useRef<string | null>(null);
    const pending = !readOnly && welcome?.highlighted === true;
    useEffect(() => {
        if (!pending || acknowledged.current === entry.agreementId) return;
        acknowledged.current = entry.agreementId;
        // A failure only means the welcome is highlighted again next time.
        void agreementsApi.welcomeSeen({ agreementId: entry.agreementId }).catch(() => undefined);
    }, [pending, entry.agreementId]);
    if (!welcome) return null;
    const { highlighted, published, nextActions } = welcome;
    if (!highlighted && published.length === 0 && nextActions.length === 0) return null;
    return (
        <div
            className={styles.welcome}
            data-highlighted={highlighted}
            data-testid="agreement-welcome"
        >
            {highlighted && <h4>{t('billing.agreements.welcome.title')}</h4>}
            {published.length > 0 && (
                <div className={styles.details}>
                    <p>{t('billing.agreements.welcome.published')}</p>
                    <ul className={styles.list}>
                        {published.map((listing) => (
                            <li key={listing.listingId}>
                                <a
                                    href={buildUrl({
                                        locale,
                                        path: editorPath(listing.vertical, listing.listingId)
                                    })}
                                >
                                    {listing.name}
                                </a>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {nextActions.length > 0 && (
                <ul className={styles.list}>
                    {nextActions.map((action) => {
                        const target = actionTarget(action);
                        return (
                            <li key={`${action.vertical}:${action.listingId ?? ''}`}>
                                <a href={buildUrl({ locale, path: target.path })}>
                                    {t(`billing.agreements.welcome.${target.key}`, undefined, {
                                        name: action.name ?? '',
                                        vertical: t(
                                            resolveMySubscriptionVerticalLabelKey({
                                                vertical: action.vertical
                                            })
                                        )
                                    })}
                                </a>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
