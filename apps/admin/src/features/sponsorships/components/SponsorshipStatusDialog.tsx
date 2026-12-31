/**
 * @file SponsorshipStatusDialog.tsx
 * Confirms approving or cancelling one sponsorship (HOS-4578). It says who sponsors, what is
 * sponsored, the level and the dates, with the names that came in the row whose button opened it.
 */

import type { ApiErrorShape } from '@repo/i18n';
import { type SponsorshipAdminListItem, SponsorshipStatusEnum } from '@repo/schemas';
import { useRef } from 'react';
import { EntityRefText } from '@/components/entity-ref/EntityRef';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { translateAdminApiError } from '@/lib/errors';
import { formatCalendarShortDate } from '@/lib/format-helpers';
import { useUpdateSponsorshipStatusMutation } from '../hooks/useSponsorshipQueries';

/** The sponsorship to decide on and what the person chose to do with it. */
export interface SponsorshipDecision {
    readonly sponsorship: SponsorshipAdminListItem;
    readonly action: 'approve' | 'cancel';
}

const NEXT_STATUS = {
    approve: SponsorshipStatusEnum.ACTIVE,
    cancel: SponsorshipStatusEnum.CANCELLED
} as const;

/**
 * The confirmation, open while it is mounted. It closes when the change is saved; if saving fails
 * it stays open and says why.
 *
 * @param props - The decision to confirm and how to close.
 */
export function SponsorshipStatusDialog({
    decision,
    onClose
}: {
    readonly decision: SponsorshipDecision;
    readonly onClose: () => void;
}) {
    const { t } = useTranslations();
    const update = useUpdateSponsorshipStatusMutation();
    // `isPending` only disables the button on the next render: this stops a second click before it.
    const saving = useRef(false);
    const { sponsorship, action } = decision;
    const { sponsor, target, level, startsAt, endsAt } = sponsorship;
    const copy = `admin-billing.sponsorships.statusDialog.${action}` as const;
    const save = () => {
        if (saving.current) return;
        saving.current = true;
        update.mutate(
            { id: sponsorship.id, sponsorshipStatus: NEXT_STATUS[action] },
            {
                onSuccess: onClose,
                onSettled: () => {
                    saving.current = false;
                }
            }
        );
    };
    const column = 'admin-billing.sponsorships.columns';

    return (
        <AlertDialog
            open
            onOpenChange={(open) => {
                if (!open && !update.isPending) onClose();
            }}
        >
            <AlertDialogContent data-testid="sponsorship-status-dialog">
                <AlertDialogHeader>
                    <AlertDialogTitle>{t(`${copy}.title`)}</AlertDialogTitle>
                    <AlertDialogDescription asChild>
                        <div className="space-y-1">
                            <p>
                                {t(`${column}.sponsor`)}: <EntityRefText entity={sponsor} />
                            </p>
                            <p>
                                {t(
                                    `admin-billing.sponsorships.targetTypes.${target.type === 'post' ? 'post' : 'event'}`
                                )}
                                : <EntityRefText entity={target} />
                            </p>
                            <p>
                                {t(`${column}.level`)}: <strong>{level.name}</strong> ·{' '}
                                {t(`admin-billing.sponsorships.tiers.${level.tier}`)}
                            </p>
                            <p>
                                {t(`${column}.startsAt`)}:{' '}
                                {formatCalendarShortDate({ date: startsAt })} ·{' '}
                                {t(`${column}.endsAt`)}: {formatCalendarShortDate({ date: endsAt })}
                            </p>
                            <p>{t(`${copy}.description`)}</p>
                        </div>
                    </AlertDialogDescription>
                </AlertDialogHeader>
                {update.isError ? (
                    <p
                        role="alert"
                        className="text-destructive text-sm"
                    >
                        {translateAdminApiError({
                            error: update.error as ApiErrorShape,
                            t,
                            fallback: t('admin-billing.sponsorships.statusDialog.error')
                        })}
                    </p>
                ) : null}
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={update.isPending}>
                        {t('admin-billing.sponsorships.statusDialog.dismiss')}
                    </AlertDialogCancel>
                    <Button
                        variant={action === 'cancel' ? 'destructive' : 'default'}
                        disabled={update.isPending}
                        onClick={save}
                    >
                        {t(`${copy}.confirm`)}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
