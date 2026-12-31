/**
 * @file GroupSendSummary.tsx
 * @description Which group an email went to and how it goes, for a row of the history (HOS-3843).
 */

import type { DirectEmailMessageListItem } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { findGroupName } from './group-send';

/** Props for GroupSendSummary. */
export type GroupSendSummaryProps = Pick<DirectEmailMessageListItem, 'segmentKey' | 'groupStatus'>;

/**
 * Name of the group and state of the send. Nothing for an email sent to typed addresses.
 *
 * @param props - GroupSendSummaryProps
 */
export function GroupSendSummary({ segmentKey, groupStatus }: GroupSendSummaryProps) {
    const { t } = useTranslations();
    if (!segmentKey) return null;
    return (
        <div className="text-muted-foreground text-xs">
            <p>{findGroupName({ segmentKey }) ?? t('admin-direct-email.group.retired')}</p>
            {groupStatus && <p>{t(`admin-direct-email.group.state.${groupStatus}` as const)}</p>}
        </div>
    );
}
