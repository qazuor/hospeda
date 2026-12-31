/**
 * @file GroupAudiencePreview.tsx
 * @description How many people a group send would reach, a sample of them, and how many are left
 * out and why (HOS-3830).
 */

import {
    DIRECT_EMAIL_GROUP_MAX_RECIPIENTS,
    type DirectEmailAudiencePreview,
    DirectEmailExclusionReasonSchema,
    type DirectEmailSegmentKey
} from '@repo/schemas';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { useTranslations } from '@/hooks/use-translations';
import { formatCount } from './group-confirm';
import { useDirectEmailAudience } from './use-direct-email-segments';

/** Props for GroupAudiencePreview. */
export interface GroupAudiencePreviewProps {
    readonly segment: DirectEmailSegmentKey;
}

/** The sentence of who is left out: the total and only the reasons that apply. */
function describeExcluded({
    excluded,
    tPlural
}: {
    readonly excluded: DirectEmailAudiencePreview['excluded'];
    readonly tPlural: ReturnType<typeof useTranslations>['tPlural'];
}): string | null {
    const reasons = DirectEmailExclusionReasonSchema.options.filter(
        (reason) => excluded[reason] > 0
    );
    if (reasons.length === 0) return null;
    return tPlural(
        'admin-direct-email.group.excluded',
        reasons.reduce((sum, reason) => sum + excluded[reason], 0),
        {
            reasons: reasons
                .map((reason) =>
                    tPlural(`admin-direct-email.group.reason.${reason}`, excluded[reason])
                )
                .join(', ')
        }
    );
}

/**
 * Preview of one group. While it loads or when it fails it shows no number at all: an old one
 * would pass for the current one.
 *
 * @param props - GroupAudiencePreviewProps
 */
export function GroupAudiencePreview({ segment }: GroupAudiencePreviewProps) {
    const { t, tPlural } = useTranslations();
    const { data, fetchStatus, isError, error, refetch } = useDirectEmailAudience({ segment });

    // Not `isFetching`: without a connection a new count is waiting, and the old one is no use.
    const isCounting = fetchStatus !== 'idle';

    if (isError && !isCounting) {
        return (
            <QueryErrorState
                error={error}
                title={t('admin-direct-email.group.audienceError')}
                onRetry={() => void refetch()}
            />
        );
    }
    if (!data || isCounting) {
        return (
            <p
                role="status"
                className="text-muted-foreground text-sm"
            >
                {t('admin-direct-email.group.audienceLoading')}
            </p>
        );
    }

    const { recipientCount, sample } = data;
    const excluded = describeExcluded({ excluded: data.excluded, tPlural });

    return (
        <section
            className="space-y-3 rounded-lg border bg-card p-4 text-sm"
            aria-label={t('admin-direct-email.group.audienceLabel')}
        >
            <p
                role="status"
                className="font-medium text-base"
            >
                {recipientCount === 0
                    ? t('admin-direct-email.group.nobody')
                    : tPlural('admin-direct-email.group.reach', recipientCount)}
            </p>
            {recipientCount > DIRECT_EMAIL_GROUP_MAX_RECIPIENTS && (
                <p className="font-medium text-destructive">
                    {t('admin-direct-email.group.tooMany', {
                        max: formatCount({ count: DIRECT_EMAIL_GROUP_MAX_RECIPIENTS })
                    })}
                </p>
            )}
            {sample.length > 0 && (
                <div className="space-y-1">
                    <p className="text-muted-foreground">
                        {sample.length < recipientCount
                            ? t('admin-direct-email.group.sampleSome')
                            : t('admin-direct-email.group.sampleAll')}
                    </p>
                    <ul className="list-disc space-y-0.5 pl-5">
                        {sample.map(({ name, email }) => (
                            <li key={email}>{name ? `${name} (${email})` : email}</li>
                        ))}
                    </ul>
                </div>
            )}
            {excluded && <p className="text-muted-foreground">{excluded}</p>}
        </section>
    );
}
