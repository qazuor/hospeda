/**
 * @file HostDashboard.client.tsx
 * @description The host dashboard's live part (HOS-2474, D19 «sin duplicación»).
 *
 * Reads `GET /protected/host/dashboard` once and draws:
 * - a StatGrid with the host's properties and unread OWNER conversations, each
 *   card with its own error state («—» plus retry, never `0`, HOS-2424);
 * - an onboarding EmptyState for a host who has no property yet;
 * - a LockedState naming the catalog plans when the plan lacks the dashboard
 *   entitlement (HOS-2214: never a raw «Entitlement required»).
 *
 * A third «Plan» card shows the current plan and one next step (HOS-2664). A fourth
 * card shows the AI chat usage of the month when the owner is entitled (HOS-2674).
 *
 * @example
 * ```astro
 * <HostDashboard client:load locale={locale} planNames={names} plansHref={href} />
 * ```
 */

import { BuildingIcon, ChatIcon } from '@repo/icons';
import { type JSX, useCallback, useEffect, useState } from 'react';
import {
    type AsyncResult,
    EmptyState,
    LinkButton,
    LockedState,
    Section,
    StatCard,
    StatGrid,
    type StatValue
} from '@/components/account/ui';
import { resolveDashboardNextStep } from '@/lib/account/dashboard-next-step';
import {
    type HostDashboardOutcome,
    resolveHostDashboardOutcome
} from '@/lib/account/host-dashboard';
import { hostDashboardApi } from '@/lib/api/endpoints-protected';
import { createT, createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { AiChatUsageStatCard } from '../account/dashboard/AiChatUsageStatCard.client';
import { HostPlanStatCard } from '../account/dashboard/HostPlanStatCard.client';
import { AnalyticsSection } from './AnalyticsSection.client';

/** Props of {@link HostDashboard}. */
export interface HostDashboardProps {
    /** Active UI locale for i18n and URL building. */
    readonly locale: SupportedLocale;
    /** Catalog names of the plans that grant the dashboard (read on the server). */
    readonly planNames: readonly string[];
    /** Translated plan names by catalog slug for the «Plan» card (read on the server). */
    readonly planNamesBySlug?: Readonly<Record<string, string>>;
    /** Where «Ver planes» goes. */
    readonly plansHref: string;
    /** Effective SSR authority to navigate to the owner inbox; counts stay visible without it. */
    readonly canViewInbox: boolean;
}

type HostState = { readonly kind: 'loading' } | HostDashboardOutcome;
type ReadyState = Extract<HostDashboardOutcome, { kind: 'ready' }>;

/**
 * Host dashboard island.
 *
 * @param props - See {@link HostDashboardProps}.
 * @returns The stats, the onboarding or the lock, and the analytics.
 */
export function HostDashboard({
    locale,
    planNames,
    planNamesBySlug = {},
    plansHref,
    canViewInbox = false
}: HostDashboardProps): JSX.Element {
    const t = createT(locale);
    const { tPlural } = createTranslations(locale);
    const [state, setState] = useState<HostState>({ kind: 'loading' });

    const load = useCallback(async () => {
        setState({ kind: 'loading' });
        try {
            const result = await hostDashboardApi.get();
            setState(resolveHostDashboardOutcome({ result }));
        } catch {
            setState({ kind: 'error' });
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    if (state.kind === 'locked') {
        return (
            <Section
                title={t('host.dashboard.summaryTitle')}
                helpId="section:host.dashboard"
            >
                <LockedState
                    locale={locale}
                    reason={{
                        kind: 'plan',
                        feature: t('host.dashboard.locked.feature'),
                        description: t('host.dashboard.locked.description'),
                        plans: planNames.map((name) => ({ name })),
                        plansHref
                    }}
                />
            </Section>
        );
    }

    const retry = () => void load();
    /** One card's state: an untrustworthy (`null`) value is an error, never a zero. */
    const cardState = (pick: (ready: ReadyState) => StatValue | null): AsyncResult<StatValue> => {
        if (state.kind === 'loading') return { status: 'loading' };
        if (state.kind === 'error') return { status: 'error', retry };
        const data = pick(state);
        return data === null ? { status: 'error', retry } : { status: 'ready', data };
    };

    /**
     * «1 publicada · 2 borradores · 2 en otro estado». The parts always add up to
     * the total: whatever is neither published nor draft (archived, paused by
     * billing, moderated) is counted as «otro estado» instead of vanishing
     * (HOS-2612). Zero parts are left out and each one takes its own plural.
     */
    const propertiesHint = (counts: {
        readonly total: number;
        readonly published: number;
        readonly draft: number;
    }): string => {
        const other = Math.max(0, counts.total - counts.published - counts.draft);
        return [
            { key: 'propertiesPublished', count: counts.published },
            { key: 'propertiesDraft', count: counts.draft },
            { key: 'propertiesOther', count: other }
        ]
            .filter((part) => part.count > 0)
            .map((part) => tPlural(`host.dashboard.widgets.${part.key}`, part.count))
            .join(' · ');
    };

    const propertiesState = cardState(({ properties }) =>
        properties === null
            ? null
            : {
                  value: properties.total,
                  nextStep: resolveDashboardNextStep({
                      kind: 'hostProperties',
                      locale,
                      ...properties
                  }),
                  detail: propertiesHint(properties)
              }
    );
    const unreadState = cardState(({ unread }) =>
        unread === null
            ? null
            : {
                  value: unread,
                  nextStep: resolveDashboardNextStep({ kind: 'hostMessages', locale, unread })
              }
    );
    const isEmpty = state.kind === 'ready' && state.properties?.total === 0;

    return (
        <>
            {/* Nothing to measure yet: the first steps come before any number or upsell. */}
            {isEmpty ? (
                <Section
                    title={t('host.dashboard.onboarding.sectionTitle')}
                    helpId="section:host.dashboard"
                >
                    <EmptyState
                        variant="compact"
                        icon={<BuildingIcon size={32} />}
                        title={t('host.dashboard.onboarding.title')}
                        description={t('host.dashboard.onboarding.description')}
                        action={
                            <LinkButton href={buildUrl({ locale, path: 'mi-cuenta/propiedades' })}>
                                {t('host.dashboard.onboarding.action')}
                            </LinkButton>
                        }
                    />
                </Section>
            ) : null}

            <StatGrid helpId="section:host.dashboard">
                <StatCard
                    id="hostProperties"
                    label={t('host.dashboard.widgets.properties')}
                    state={propertiesState}
                    locale={locale}
                    icon={<BuildingIcon size={20} />}
                    link={{
                        href: buildUrl({ locale, path: 'mi-cuenta/propiedades' }),
                        label: t('host.dashboard.widgets.manage')
                    }}
                />
                <StatCard
                    id="hostUnreadMessages"
                    label={t('host.dashboard.widgets.messages')}
                    state={unreadState}
                    locale={locale}
                    icon={<ChatIcon size={20} />}
                    link={
                        canViewInbox
                            ? {
                                  // The OWNER inbox, never the guest one (HOS-2418).
                                  href: buildUrl({
                                      locale,
                                      path: 'mi-cuenta/consultas-propietario'
                                  }),
                                  label: t('host.dashboard.widgets.viewAll')
                              }
                            : undefined
                    }
                />
                <HostPlanStatCard
                    locale={locale}
                    planNames={planNamesBySlug}
                />
                <AiChatUsageStatCard
                    locale={locale}
                    vertical="accommodation"
                    plansHref={plansHref}
                />
            </StatGrid>

            {state.kind === 'ready' && !isEmpty ? <AnalyticsSection locale={locale} /> : null}
        </>
    );
}
