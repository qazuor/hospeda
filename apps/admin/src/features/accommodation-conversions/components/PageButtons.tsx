import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';

const ROOT = 'admin-pages.accommodationConversions';

/** The buttons to go through the pages of a list. */
export function PageButtons({
    page,
    totalPages,
    onPageChange
}: {
    readonly page: number;
    readonly totalPages: number;
    readonly onPageChange: (page: number) => void;
}) {
    const { t } = useTranslations();
    return (
        <div className="flex items-center gap-2">
            <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
            >
                {t(`${ROOT}.previous`)}
            </Button>
            <span className="text-sm">{t(`${ROOT}.pageOf`, { page, total: totalPages })}</span>
            <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
            >
                {t(`${ROOT}.next`)}
            </Button>
        </div>
    );
}
