import {
    CancelIcon,
    CheckCircleIcon,
    ClockIcon,
    DeleteIcon,
    EditIcon,
    FileTextIcon,
    type IconProps
} from '@repo/icons';
import type { CommercialProposalStatus } from '@repo/schemas';
import type { ComponentProps, ComponentType } from 'react';
import { Badge } from '@/components/ui/badge';
import { useTranslations } from '@/hooks/use-translations';

/** Each status has its own icon and text, so it never depends on the color alone. */
const STATUS_LOOK = {
    CONVERTED: { icon: CheckCircleIcon, variant: 'success' },
    ERASED: { icon: DeleteIcon, variant: 'outline' },
    DRAFT: { icon: EditIcon, variant: 'secondary' },
    ACCEPTED: { icon: CheckCircleIcon, variant: 'success' },
    REJECTED: { icon: CancelIcon, variant: 'destructive' },
    EXPIRED: { icon: ClockIcon, variant: 'outline' },
    ISSUED: { icon: FileTextIcon, variant: 'default' }
} as const satisfies Record<
    CommercialProposalStatus,
    {
        readonly icon: ComponentType<IconProps>;
        readonly variant: ComponentProps<typeof Badge>['variant'];
    }
>;

/** The status of a proposal, or the answer shown beside an erased one. */
export function ProposalStatusBadge({ status }: { readonly status: CommercialProposalStatus }) {
    const { t } = useTranslations();
    const { icon: Icon, variant } = STATUS_LOOK[status];
    return (
        <Badge
            variant={variant}
            className="gap-1 whitespace-nowrap"
        >
            <Icon
                className="h-3 w-3"
                aria-hidden="true"
            />
            {t(`admin-commercial-proposals.status.${status}`)}
        </Badge>
    );
}
