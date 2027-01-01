import { CancelIcon, CheckCircleIcon, ClockIcon, FileTextIcon, type IconProps } from '@repo/icons';
import type { AdminAgreementListResponse } from '@repo/schemas';
import type { ComponentProps, ComponentType } from 'react';
import { Badge } from '@/components/ui/badge';
import { useTranslations } from '@/hooks/use-translations';

type AgreementStatus = AdminAgreementListResponse['items'][number]['status'];

interface Look {
    readonly icon: ComponentType<IconProps>;
    readonly variant: ComponentProps<typeof Badge>['variant'];
}

/** Recovered from 25f9cd06c7: text and icons make status independent of color. */
const AGREEMENT_LOOK = {
    OFFERED: { icon: FileTextIcon, variant: 'default' },
    ACTIVE: { icon: CheckCircleIcon, variant: 'success' },
    ENDED: { icon: ClockIcon, variant: 'outline' },
    WITHDRAWN: { icon: CancelIcon, variant: 'secondary' }
} as const satisfies Record<AgreementStatus, Look>;

/** Agreement lifecycle badge; payer status has its own column in the list. */
export function AgreementStatusBadges({ status }: { readonly status: AgreementStatus }) {
    const { t } = useTranslations();
    const look = AGREEMENT_LOOK[status];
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
            {t(`admin-billing.agreements.status.${status}`)}
        </Badge>
    );
}
