import {
    CancelIcon,
    CheckCircleIcon,
    ClockIcon,
    EditIcon,
    FileTextIcon,
    type IconProps,
    RefreshIcon
} from '@repo/icons';
import type { AdminAgreementDetailResponse, AdminAgreementVersion } from '@repo/schemas';
import type { ComponentProps, ComponentType } from 'react';
import { Badge } from '@/components/ui/badge';
import { useTranslations } from '@/hooks/use-translations';
import { type SubscriptionStatus, subscriptionStatusKey } from '../lib/agreement-format';

interface Look {
    readonly icon: ComponentType<IconProps>;
    readonly variant: ComponentProps<typeof Badge>['variant'];
}

/** Each status has its own icon and text, so it never depends on the color alone. */
const AGREEMENT_LOOK = {
    OFFERED: { icon: FileTextIcon, variant: 'default' },
    ACTIVE: { icon: CheckCircleIcon, variant: 'success' },
    ENDED: { icon: ClockIcon, variant: 'outline' },
    WITHDRAWN: { icon: CancelIcon, variant: 'secondary' }
} as const satisfies Record<AdminAgreementDetailResponse['status'], Look>;

const VERSION_LOOK = {
    OFFERED: { icon: FileTextIcon, variant: 'default' },
    APPLYING: { icon: RefreshIcon, variant: 'secondary' },
    ACTIVE: { icon: CheckCircleIcon, variant: 'success' },
    SUPERSEDED: { icon: EditIcon, variant: 'outline' },
    WITHDRAWN: { icon: CancelIcon, variant: 'secondary' },
    FAILED: { icon: CancelIcon, variant: 'destructive' },
    ENDED: { icon: ClockIcon, variant: 'outline' }
} as const satisfies Record<AdminAgreementVersion['status'], Look>;

function StatusBadge({ look, label }: { readonly look: Look; readonly label: string }) {
    const Icon = look.icon;
    return (
        <Badge
            variant={look.variant}
            className="gap-1 whitespace-nowrap"
        >
            <Icon
                className="h-3 w-3"
                aria-hidden="true"
            />
            {label}
        </Badge>
    );
}

/** The state of an agreement and, when somebody pays it, the state of that subscription. */
export function AgreementStatusBadges({
    status,
    payerStatus = null
}: {
    readonly status: AdminAgreementDetailResponse['status'];
    readonly payerStatus?: SubscriptionStatus | null;
}) {
    const { t } = useTranslations();
    return (
        <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
                look={AGREEMENT_LOOK[status]}
                label={t(`admin-billing.agreements.status.${status}`)}
            />
            {payerStatus && (
                <span className="flex items-center gap-1 text-muted-foreground text-sm">
                    {t('admin-billing.agreements.payerStatus', {
                        status: t(subscriptionStatusKey({ status: payerStatus }))
                    })}
                </span>
            )}
        </div>
    );
}

/** The state of one version of an agreement. */
export function AgreementVersionStatusBadge({
    status
}: {
    readonly status: AdminAgreementVersion['status'];
}) {
    const { t } = useTranslations();
    return (
        <StatusBadge
            look={VERSION_LOOK[status]}
            label={t(`admin-billing.agreements.versionStatus.${status}`)}
        />
    );
}
