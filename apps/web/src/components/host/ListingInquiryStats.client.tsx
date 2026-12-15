import type { ConversationVertical } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { Section } from '@/components/account/ui/Section';
import { hostAnalyticsApi } from '@/lib/api/endpoints-protected';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { InquiryTrendWidget } from './InquiryTrendWidget.client';
import { ResponseRateWidget } from './ResponseRateWidget.client';

/**
 * Per-listing inquiry statistics (response rate and monthly inquiries) for the
 * venue and experience owner portal (HOS-2186). The API applies the per-vertical
 * `view_basic_stats` gate; when it refuses, the island renders nothing.
 *
 * @param props.listings - The owner's listings of this vertical (id and name).
 * @param props.locale - UI locale.
 * @param props.vertical - The vertical the listings belong to.
 */
export function ListingInquiryStats({
    listings,
    locale,
    vertical
}: {
    readonly listings: readonly { readonly id: string; readonly name: string }[];
    readonly locale: SupportedLocale;
    readonly vertical: ConversationVertical;
}) {
    const { t } = createTranslations(locale);
    const [listingId, setListingId] = useState(listings[0]?.id ?? '');
    const [state, setState] = useState<{
        readonly listingId: string;
        readonly rate: Awaited<ReturnType<typeof hostAnalyticsApi.getResponseRate>>;
        readonly trend: Awaited<ReturnType<typeof hostAnalyticsApi.getInquiryTrend>>;
    }>();

    useEffect(() => {
        if (!listingId) return;
        let cancelled = false;
        const load = async () => {
            const [rate, trend] = await Promise.all([
                hostAnalyticsApi.getResponseRate({ listingId, vertical }),
                hostAnalyticsApi.getInquiryTrend({ listingId, vertical })
            ]);
            if (!cancelled) setState({ listingId, rate, trend });
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, [listingId, vertical]);

    if (!listingId) return null;
    const current = state?.listingId === listingId ? state : undefined;
    if (current?.rate.ok === false && current.rate.error.code === 'ENTITLEMENT_REQUIRED')
        return null;

    return (
        <Section
            title={t('conversations.inbox.ownerInboxTitle')}
            helpId="section:comercio.metricas"
        >
            <select
                aria-label={t('listing.owner.list.venueStats.title')}
                value={listingId}
                onChange={(event) => setListingId(event.currentTarget.value)}
            >
                {listings.map((listing) => (
                    <option
                        key={listing.id}
                        value={listing.id}
                    >
                        {listing.name}
                    </option>
                ))}
            </select>
            <ResponseRateWidget
                locale={locale}
                data={current?.rate.ok ? current.rate.data : undefined}
                isLoading={!current}
                error={
                    current?.rate.ok === false
                        ? t('host.dashboard.analytics.responseRate.error')
                        : null
                }
            />
            <InquiryTrendWidget
                locale={locale}
                data={current?.trend.ok ? current.trend.data : undefined}
                isLoading={!current}
                error={
                    current?.trend.ok === false
                        ? t('host.dashboard.analytics.inquiries.error')
                        : null
                }
            />
        </Section>
    );
}
