import { CloseIcon } from '@repo/icons';
import { Badge } from '@/components/ui-wrapped/Badge';
import { useTranslations } from '@/hooks/use-translations';

/**
 * Removable chip of a list narrowed to one person by an id in its address (HOS-4165). The list
 * itself shows who it is, so the chip never needs the id or the email.
 *
 * @param props.onRemove - Drops the filter from the address.
 */
export function PersonFilterChip({ onRemove }: { readonly onRemove: () => void }) {
    const { t } = useTranslations();
    return (
        <Badge
            variant="outline"
            size="sm"
            rightIcon={
                <button
                    type="button"
                    onClick={onRemove}
                    aria-label={t('admin-filters.person.remove')}
                    className="ml-0.5 rounded-sm hover:bg-muted-foreground/20 focus:outline-none focus:ring-1 focus:ring-ring"
                >
                    <CloseIcon size={14} />
                </button>
            }
        >
            {t('admin-filters.person.label')}
        </Badge>
    );
}
