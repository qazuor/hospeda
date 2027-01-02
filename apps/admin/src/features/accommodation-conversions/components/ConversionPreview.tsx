/**
 * What the saved plan of a conversion would do (HOS-55, U13.15, docs/06 section 5), in its six
 * blocks. Every quantity, notice and impediment is the one the API answers: nothing is worked out
 * here.
 */
import { formatCurrency, unitNounWord } from '@repo/i18n';
import type { ConversionAdminDetail, ConversionPreviewResponse } from '@repo/schemas';
import type { ReactNode } from 'react';
import { translateAmenityName } from '@/components/entity-form/fields/entity-selects/utils/amenity-api.utils';
import { translateFeatureName } from '@/components/entity-form/fields/entity-selects/utils/feature-api.utils';
import { describeMissing } from '@/features/accommodations/utils/unit-errors';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import type { ConversionListingData } from '../hooks/useConversionListings';
import { describeImpediment } from '../utils/conversion-impediments';
import { PlanBlock } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions';
const WARNING_CLASS = 'rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm';

const MOVED = [
    'reviews',
    'conversations',
    'photos',
    'favorites',
    'calendars',
    'calendarExports'
] as const;

/** What of the listings that disappear does not pass. One the panel does not know is named. */
const LOST_ITEMS = [
    'TEXTS',
    'SEO',
    'VIDEOS',
    'CONTACT',
    'SOCIAL_NETWORKS',
    'POLICIES',
    'PROMOTIONS',
    'STATS',
    'LOCATION_EXCEPTIONS',
    'PREVIEW_LINKS',
    'FIX_REQUESTS'
] as const;

type Notice = ConversionPreviewResponse['notices'][number];

/** Props of {@link ConversionPreview}. */
export interface ConversionPreviewProps {
    readonly detail: ConversionAdminDetail;
    readonly preview: ConversionPreviewResponse;
    /** The listings of the conversion, when they were read: they name what the preview gives ids of. */
    readonly listings: ReadonlyMap<string, ConversionListingData> | null;
}

const Facts = ({ rows }: { readonly rows: readonly (readonly [string, ReactNode])[] }) => (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
            <div
                key={label}
                className="min-w-0"
            >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="whitespace-pre-wrap break-words">{value}</dd>
            </div>
        ))}
    </dl>
);

const Items = ({
    items
}: {
    readonly items: readonly (readonly [key: string, content: ReactNode])[];
}) => (
    <ul className="list-disc space-y-1 break-words pl-5 text-sm">
        {items.map(([key, content]) => (
            <li key={key}>{content}</li>
        ))}
    </ul>
);

const Empty = ({ children }: { readonly children: ReactNode }) => (
    <p className="text-muted-foreground text-sm">{children}</p>
);

/** The six blocks of the preview: stays, moves, is lost, plan, notices and impediments. */
export function ConversionPreview({ detail, preview, listings }: ConversionPreviewProps) {
    const { t, locale } = useTranslations();
    const { stays, moves, lost, plan, notices, impediments } = preview;
    const nameOf = (id: string) => detail.listings.find((one) => one.id === id)?.name ?? id;
    const groupNames = new Map<string, string>(stays.groups.map(({ id, name }) => [id, name]));
    const groupName = (id: string) => groupNames.get(id) ?? t(`${ROOT}.preview.unnamedGroup`);
    const unitNames = new Map<string, string>(plan.units.map(({ id, name }) => [id, name]));
    const rows = [...(listings?.values() ?? [])];
    const slugs = new Map(
        rows.flatMap(({ amenities, features }) =>
            [...amenities, ...features].map(({ id, slug }) => [id, slug] as const)
        )
    );
    const cities = new Map(
        rows.flatMap(({ address: { destinationId, city } }) =>
            destinationId && city ? [[destinationId, city] as const] : []
        )
    );
    const noun = unitNounWord({ noun: stays.unitNoun, locale: locale as 'es' });
    const money = (amountMinor: number | null, currency: string) =>
        amountMinor === null
            ? t(`${ROOT}.prices.none`)
            : formatMinorUnits({ amountMinor, currency });
    const named = (id: string, translate: (slug: string) => string) => {
        const slug = slugs.get(id);
        return slug ? translate(slug) : t(`${ROOT}.preview.unnamed`);
    };

    const describeNotice = (notice: Notice): ReactNode => {
        const key = `${ROOT}.preview.notices.${notice.code}` as const;
        switch (notice.code) {
            case 'ADDRESS_CORRECTED':
                return t(key, {
                    name: nameOf(notice.listingId),
                    address: [`${notice.street} ${notice.number}`, cities.get(notice.destinationId)]
                        .filter(Boolean)
                        .join(', '),
                    reason: notice.reason
                });
            case 'PRICE_CORRECTED':
                return t(key, { name: nameOf(notice.listingId) });
            case 'GROUP_INCOMPLETE':
                return t(key, {
                    group: groupName(notice.groupId),
                    fields: describeMissing({ missing: notice.missing, t })
                });
            case 'GROUP_PHOTOS_DEPEND_ON_PLAN':
                return t(key, {
                    groups: notice.groups
                        .map(({ groupId, photos }) =>
                            t(`${ROOT}.preview.groupPhotos`, {
                                group: groupName(groupId),
                                count: photos
                            })
                        )
                        .join('; ')
                });
            case 'NO_COVER':
                return t(key);
            default:
                return t(key, { count: notice.count });
        }
    };

    const describeLost = (item: string) => {
        const known = LOST_ITEMS.find((one) => one === item);
        return known ? t(`${ROOT}.preview.lost.item.${known}`) : item;
    };
    const moved = MOVED.filter((key) => moves[key] > 0);
    const isNothingLost =
        lost.listings.length +
            lost.items.length +
            lost.featureIds.length +
            lost.amenityIds.length ===
        0;

    return (
        <div className="space-y-4">
            <PlanBlock title={t(`${ROOT}.preview.stays.title`)}>
                <Facts
                    rows={[
                        [t(`${ROOT}.preview.stays.name`), stays.name],
                        [t(`${ROOT}.preview.stays.address`), `/${stays.slug}`],
                        [t(`${ROOT}.category.family`), t(`${ROOT}.families.${stays.family}`)],
                        [t(`${ROOT}.category.type`), t(`${ROOT}.types.${stays.type}` as never)],
                        [t(`${ROOT}.category.noun`), noun.plural],
                        [
                            t(`${ROOT}.preview.stays.priceFrom`),
                            stays.priceFrom
                                ? formatCurrency({
                                      value: stays.priceFrom.price,
                                      currency: stays.priceFrom.currency,
                                      locale
                                  })
                                : t(`${ROOT}.prices.none`)
                        ],
                        [
                            t(`${ROOT}.preview.stays.cover`),
                            t(
                                `${ROOT}.preview.stays.${stays.coverPhotoId ? 'hasCover' : 'noCover'}`
                            )
                        ],
                        [t(`${ROOT}.preview.stays.summary`), stays.summary],
                        [t(`${ROOT}.preview.stays.description`), stays.description]
                    ]}
                />
                {stays.groups.length > 0 ? (
                    <Items
                        items={stays.groups.map((group) => [
                            group.id,
                            t(`${ROOT}.preview.stays.group`, {
                                name: group.name,
                                units: group.unitCount,
                                capacity: group.capacity ?? '—',
                                price: money(group.priceMinor, group.currency)
                            })
                        ])}
                    />
                ) : (
                    <Empty>{t(`${ROOT}.preview.stays.noGroups`)}</Empty>
                )}
            </PlanBlock>
            <PlanBlock title={t(`${ROOT}.preview.moves.title`)}>
                {moved.length > 0 ? (
                    <Items
                        items={moved.map((key) => [
                            key,
                            t(`${ROOT}.preview.moves.${key}`, { count: moves[key] })
                        ])}
                    />
                ) : (
                    <Empty>{t(`${ROOT}.preview.moves.none`)}</Empty>
                )}
            </PlanBlock>
            <PlanBlock title={t(`${ROOT}.preview.lost.title`)}>
                {isNothingLost ? <Empty>{t(`${ROOT}.preview.lost.none`)}</Empty> : null}
                {lost.listings.length > 0 ? (
                    <>
                        <p className="text-sm">{t(`${ROOT}.preview.lost.listings`)}</p>
                        <Items
                            items={lost.listings.map(({ id, name, slug }) => [
                                id,
                                `${name} (/${slug})`
                            ])}
                        />
                    </>
                ) : null}
                {lost.items.length > 0 ? (
                    <>
                        <p className="text-sm">{t(`${ROOT}.preview.lost.items`)}</p>
                        <Items items={lost.items.map((item) => [item, describeLost(item)])} />
                    </>
                ) : null}
                {lost.featureIds.length > 0 ? (
                    <>
                        <p className="text-sm">{t(`${ROOT}.preview.lost.features`)}</p>
                        <Items
                            items={lost.featureIds.map((id) => [
                                id,
                                named(id, translateFeatureName)
                            ])}
                        />
                    </>
                ) : null}
                {lost.amenityIds.length > 0 ? (
                    <div className={WARNING_CLASS}>
                        <p>{t(`${ROOT}.notices.lostAmenities`)}</p>
                        <Items
                            items={lost.amenityIds.map((id) => [
                                id,
                                named(id, translateAmenityName)
                            ])}
                        />
                    </div>
                ) : null}
            </PlanBlock>
            <PlanBlock title={t(`${ROOT}.preview.plan.title`)}>
                <Facts
                    rows={[
                        [
                            t(`${ROOT}.preview.plan.maxUnits`),
                            plan.maxUnits ?? t(`${ROOT}.preview.plan.unlimited`)
                        ],
                        [t(`${ROOT}.preview.plan.unitsInUse`), plan.unitsInUse]
                    ]}
                />
                {plan.planRequired ? (
                    <p className={WARNING_CLASS}>{t(`${ROOT}.preview.plan.required`)}</p>
                ) : null}
                {plan.units.length > 0 ? (
                    <Items
                        items={plan.units.map(({ id, name, groupId, status }) => [
                            id,
                            t(`${ROOT}.preview.plan.unit`, {
                                name,
                                group: groupName(groupId),
                                status: t(`admin-pages.accommodations.units.status.${status}`)
                            })
                        ])}
                    />
                ) : (
                    <Empty>{t(`${ROOT}.preview.plan.noUnits`)}</Empty>
                )}
                {plan.storedUnitIds.length > 0 ? (
                    <p className={WARNING_CLASS}>
                        {t(`${ROOT}.preview.plan.stored`, {
                            names: plan.storedUnitIds
                                .map((id) => unitNames.get(id) ?? id)
                                .join(', ')
                        })}
                    </p>
                ) : null}
            </PlanBlock>
            <PlanBlock title={t(`${ROOT}.preview.notices.title`)}>
                {notices.length > 0 ? (
                    <Items
                        items={notices.map((notice, index) => [
                            `${notice.code}-${index}`,
                            describeNotice(notice)
                        ])}
                    />
                ) : (
                    <Empty>{t(`${ROOT}.preview.notices.none`)}</Empty>
                )}
            </PlanBlock>
            <PlanBlock title={t(`${ROOT}.preview.impediments.title`)}>
                {impediments.length > 0 ? (
                    <div className={WARNING_CLASS}>
                        <p className="font-medium">{t(`${ROOT}.notices.impediments`)}</p>
                        <Items
                            items={impediments.map((impediment) => [
                                `${impediment.code}-${impediment.listingIds.join()}`,
                                describeImpediment({ impediment, nameOf, t })
                            ])}
                        />
                    </div>
                ) : (
                    <Empty>{t(`${ROOT}.preview.impediments.none`)}</Empty>
                )}
            </PlanBlock>
        </div>
    );
}
