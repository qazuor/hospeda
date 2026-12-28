import { Badge } from '@/components/ui/badge';
import { useTranslations } from '@/hooks/use-translations';

/** Whether a list row is a deleted one. Only rows whose schema carries `deletedAt` can tell. */
export function isDeletedRow(row: unknown): boolean {
    return typeof row === 'object' && row !== null && 'deletedAt' in row && Boolean(row.deletedAt);
}

/**
 * "Deleted" label of a deleted row. It takes the place of the inline state editor: a deleted row
 * is not edited from the list, it is restored first (HOS-3818).
 */
export function DeletedRowBadge() {
    const { t } = useTranslations();
    return <Badge variant="destructive">{t('admin-entities.states.deleted')}</Badge>;
}
