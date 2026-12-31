/**
 * @file RecipientStatusBadge.tsx
 * @description Status pill for one direct email recipient (HOS-2685). Covers the
 * stored statuses and the `sent | failed | suppressed` subset of a send result.
 * `GroupResultBadge` is the same pill for one person of a group send (HOS-3843).
 */

import {
    type DirectEmailGroupRecipientStatus,
    DirectEmailRecipientStatusEnum
} from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';

/** Tailwind classes per status. */
const STATUS_STYLES: Readonly<Record<DirectEmailGroupRecipientStatus, string>> = {
    [DirectEmailRecipientStatusEnum.PENDING]: 'border-border text-muted-foreground',
    [DirectEmailRecipientStatusEnum.SENDING]: 'border-info/30 bg-info/15 text-info',
    [DirectEmailRecipientStatusEnum.NOT_SENT]: 'border-warning/30 bg-warning/15 text-warning',
    [DirectEmailRecipientStatusEnum.SENT]: 'border-info/30 bg-info/15 text-info',
    [DirectEmailRecipientStatusEnum.FAILED]:
        'border-destructive/30 bg-destructive/15 text-destructive',
    [DirectEmailRecipientStatusEnum.SUPPRESSED]: 'border-warning/30 bg-warning/15 text-warning',
    [DirectEmailRecipientStatusEnum.DELIVERED]: 'border-success/30 bg-success/15 text-success',
    [DirectEmailRecipientStatusEnum.OPENED]: 'border-success/30 bg-success/15 text-success',
    [DirectEmailRecipientStatusEnum.BOUNCED]:
        'border-destructive/30 bg-destructive/15 text-destructive',
    uncertain: 'border-warning/30 border-dashed bg-warning/15 text-warning'
};

function StatusPill({
    status,
    label
}: {
    readonly status: DirectEmailGroupRecipientStatus;
    readonly label: string;
}) {
    return (
        <span
            data-status={status}
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium text-xs ${STATUS_STYLES[status]}`}
        >
            {label}
        </span>
    );
}

/** Props for RecipientStatusBadge. */
export interface RecipientStatusBadgeProps {
    readonly status: DirectEmailRecipientStatusEnum;
}

/**
 * Colored, translated status pill.
 *
 * @param props - RecipientStatusBadgeProps
 */
export function RecipientStatusBadge({ status }: RecipientStatusBadgeProps) {
    const { t } = useTranslations();
    return (
        <StatusPill
            status={status}
            label={t(`admin-direct-email.status.${status}` as const)}
        />
    );
}

/** Props for GroupResultBadge. */
export interface GroupResultBadgeProps {
    readonly result: DirectEmailGroupRecipientStatus;
}

/**
 * Result of one person of a group send.
 *
 * @param props - GroupResultBadgeProps
 */
export function GroupResultBadge({ result }: GroupResultBadgeProps) {
    const { t } = useTranslations();
    return (
        <StatusPill
            status={result}
            label={t(`admin-direct-email.group.result.${result}` as const)}
        />
    );
}
