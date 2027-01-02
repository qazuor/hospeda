/**
 * Who moved a conversion and when, and what applying it moved (HOS-55, U13.15). The API gives ids:
 * each person is named by their account, and linked to it when the name cannot be read.
 */
import { type ConversionAdminDetail, UserAdminSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi } from '@/lib/api/client';
import { withTimeLimit } from '@/lib/api/time-limit';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { formatConversionDate } from '../utils/conversion-dates';
import { PlanBlock } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions.history';

/** What applying can count. One the panel does not know is told by its name. */
const COUNTS = [
    'retiredListings',
    'groups',
    'units',
    'photos',
    'reviews',
    'repeatedReviews',
    'returnedReviews',
    'conversations',
    'mergedConversations',
    'favorites',
    'repeatedFavorites',
    'alerts',
    'repeatedAlerts',
    'amenities',
    'features',
    'faqs',
    'calendars',
    'calendarExports',
    'occupiedDays',
    'qrCodes',
    'posts',
    'externalReputations',
    'endedPromotions',
    'endedLocationExceptions',
    'endedLocationExceptionRequests',
    'revokedPreviewLinks',
    'closedFixRequests'
] as const;

const nameSchema = UserAdminSchema.pick({ displayName: true, firstName: true, lastName: true });

/** The rows of what is known of a conversion. */
type HistoryRow =
    | 'preparedBy'
    | 'preparedAt'
    | 'acceptedBy'
    | 'acceptedAt'
    | 'appliedBy'
    | 'appliedAt'
    | 'declinedAt'
    | 'cancelledAt';

/** A person, by name. */
function Person({ id }: { readonly id: string | null }) {
    const { t } = useTranslations();
    const { data } = useQuery({
        queryKey: ['accommodation-conversion-person', id],
        queryFn: async ({ signal }) => {
            const { data: user } = await fetchApi({
                path: `/api/v1/admin/users/${id}`,
                schema: nameSchema,
                route: '/api/v1/admin/users/:id',
                signal: withTimeLimit({ signal })
            });
            return user;
        },
        enabled: id !== null,
        retry: false
    });
    if (id === null) return <>{t(`${ROOT}.unknown`)}</>;
    const name =
        data?.displayName || [data?.firstName, data?.lastName].filter(Boolean).join(' ') || null;
    return (
        <Link
            to={ADMIN_ROUTES.users.detail}
            params={{ id }}
            className="underline"
        >
            {name ?? t(`${ROOT}.account`)}
        </Link>
    );
}

/** What is known of how a conversion got where it is. */
export function ConversionHistory({ detail }: { readonly detail: ConversionAdminDetail }) {
    const { t } = useTranslations();
    const rows: (readonly [label: string, value: ReactNode])[] = [];
    const add = (key: HistoryRow, value: ReactNode) => rows.push([t(`${ROOT}.${key}`), value]);

    if (detail.preparedAt || detail.preparedById) {
        add('preparedBy', <Person id={detail.preparedById} />);
        add('preparedAt', formatConversionDate(detail.preparedAt));
    }
    if (detail.acceptedAt) {
        // Only the owner can accept.
        add('acceptedBy', <Person id={detail.ownerId} />);
        add('acceptedAt', formatConversionDate(detail.acceptedAt));
    }
    if (detail.status === 'APPLIED') {
        add('appliedBy', <Person id={detail.appliedById} />);
        add('appliedAt', formatConversionDate(detail.appliedAt));
    }
    // A closed conversion does not change again: its last change is the one that closed it.
    if (detail.status === 'DECLINED') add('declinedAt', formatConversionDate(detail.updatedAt));
    if (detail.status === 'CANCELLED') add('cancelledAt', formatConversionDate(detail.updatedAt));

    const counts = Object.entries(detail.result ?? {}).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0
    );
    if (rows.length === 0 && counts.length === 0) return null;

    return (
        <PlanBlock title={t(`${ROOT}.title`)}>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
                {rows.map(([label, value]) => (
                    <div key={label}>
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
            {detail.status === 'APPLIED' ? (
                counts.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {counts.map(([key, count]) => {
                            const known = COUNTS.find((one) => one === key);
                            return (
                                <li key={key}>
                                    {known
                                        ? t(`${ROOT}.counts.${known}`, { count })
                                        : t(`${ROOT}.counts.other`, { key, count })}
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <p className="text-muted-foreground text-sm">{t(`${ROOT}.noCounts`)}</p>
                )
            ) : null}
        </PlanBlock>
    );
}
