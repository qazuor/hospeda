import type { CommercialProposalWarning } from '@repo/schemas';
import { useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';

/** Explicit catalog actions; rendering a warning never changes the draft. */
export function ProposalCatalogWarnings({
    warnings,
    baseUnavailable = false,
    onRefresh,
    onChoosePlan
}: {
    readonly warnings: readonly CommercialProposalWarning[];
    readonly baseUnavailable?: boolean;
    readonly onRefresh: () => void;
    readonly onChoosePlan: () => void;
}) {
    const { t } = useTranslations();
    const [confirm, setConfirm] = useState(false);
    if (!warnings.length && !baseUnavailable) return null;
    const retired = baseUnavailable || warnings.some(({ code }) => code === 'PLAN_RETIRED');
    const removes = warnings.some(({ code }) => code === 'COMPLEMENT_RETIRED');
    return (
        <div className="space-y-2 rounded border border-amber-500 p-3">
            {baseUnavailable ? (
                <p role="status">{t('admin-commercial-proposals.catalog.baseUnavailable')}</p>
            ) : null}
            {warnings.map(({ code, path }) => (
                <p
                    role="status"
                    key={`${code}:${path}`}
                >
                    {t(`admin-commercial-proposals.catalog.${code}`)}
                </p>
            ))}
            <Button
                type="button"
                variant="outline"
                onClick={() =>
                    retired ? onChoosePlan() : removes ? setConfirm(true) : onRefresh()
                }
            >
                {t(
                    retired
                        ? 'admin-commercial-proposals.catalog.choosePlan'
                        : 'admin-commercial-proposals.catalog.refresh'
                )}
            </Button>
            <AlertDialog
                open={confirm}
                onOpenChange={setConfirm}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('admin-commercial-proposals.catalog.refresh')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('admin-commercial-proposals.catalog.removeConfirmation')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>
                            {t('admin-commercial-proposals.common.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction onClick={onRefresh}>
                            {t('admin-commercial-proposals.common.confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
