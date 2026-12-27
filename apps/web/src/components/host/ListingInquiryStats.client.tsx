import type { ConversationVertical } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { Disclosure } from '@/components/account/ui/Disclosure';
import { Section } from '@/components/account/ui/Section';
import { ListingPicker } from '@/components/listing/ListingPicker.client';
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
    const { t, tPlural } = createTranslations(locale);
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
            title={t(`listing.owner.messages.title.${vertical}`)}
            helpId="section:comercio.metricas"
        >
            <ListingPicker
                locale={locale}
                label={t('listing.owner.engagement.listing', 'Publicación')}
                listings={listings}
                value={listingId}
                onChange={setListingId}
            />
            {/* Closed by default, with the key figure in the trigger. */}
            <Disclosure
                summary={
                    current?.trend.ok
                        ? tPlural(
                              'listing.owner.messages.summary',
                              current.trend.data.months.reduce((sum, m) => sum + m.count, 0)
                          )
                        : t('listing.owner.messages.detail', 'Ver detalle')
                }
            >
                <ResponseRateWidget
                    embedded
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
                    embedded
                    locale={locale}
                    data={current?.trend.ok ? current.trend.data : undefined}
                    isLoading={!current}
                    error={
                        current?.trend.ok === false
                            ? t('host.dashboard.analytics.inquiries.error')
                            : null
                    }
                />
            </Disclosure>
        </Section>
    );
}
