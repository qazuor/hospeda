/**
 * "Dar días" dialog of the admin trial card (HOS-2966 §8): days (1..365) and a
 * mandatory reason, with a summary line computed in the client. It extends a
 * running trial or reopens an expired one, through `useGrantTrialDaysMutation`.
 */

import { formatDate } from '@repo/i18n';
import { LoaderIcon } from '@repo/icons';
import {
    AdminReopenTrialRequestSchema,
    type SubscribeDestinationVerticalSchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/ToastProvider';
import { Textarea } from '@/components/ui/textarea';
import {
    type GrantTrialDaysMode,
    useGrantTrialDaysMutation
} from '@/features/users/hooks/useGrantTrialDays';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError, translateAdminApiError } from '@/lib/errors';

const DAY_MS = 86_400_000;
const KEY = 'admin-pages.access.users.trialSummary.grantDays' as const;

/** Only the two fields the admin types; the bounds come from the reopen request schema. */
const GrantTrialDaysFormSchema = AdminReopenTrialRequestSchema.pick({ days: true, reason: true });

/** Props of {@link GrantTrialDaysDialog}. */
export interface GrantTrialDaysDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly userId: string;
    readonly vertical: (typeof SubscribeDestinationVerticalSchema.options)[number];
    /** `extend` for a running trial, `reopen` for an expired one. */
    readonly mode: GrantTrialDaysMode;
    /** The trial's current end (ISO). */
    readonly currentEndsAt: string;
    /** The instant the summary line is computed against. */
    readonly now: Date;
}

/** Dialog that grants trial days by extending or reopening. */
export function GrantTrialDaysDialog({
    open,
    onOpenChange,
    userId,
    vertical,
    mode,
    currentEndsAt,
    now
}: GrantTrialDaysDialogProps) {
    const { t, locale } = useTranslations();
    const { addToast } = useToast();
    const mutation = useGrantTrialDaysMutation();
    const daysId = useId();
    const reasonId = useId();
    const [validation, setValidation] = useState<'days' | 'reason' | null>(null);

    const form = useForm({
        defaultValues: { days: 30, reason: '' },
        onSubmit: async ({ value }) => {
            const parsed = GrantTrialDaysFormSchema.safeParse(value);
            if (!parsed.success) {
                setValidation(parsed.error.issues[0]?.path[0] === 'days' ? 'days' : 'reason');
                return;
            }
            setValidation(null);
            try {
                const result = await mutation.mutateAsync({
                    userId,
                    vertical,
                    mode,
                    days: parsed.data.days,
                    reason: parsed.data.reason
                });
                addToast({
                    title: t(`${KEY}.successTitle`),
                    message: t(`${KEY}.successMessage`, {
                        date: formatDate({ date: result.endsAt, locale })
                    }),
                    variant: 'success'
                });
                onOpenChange(false);
                form.reset();
            } catch (error) {
                addToast({
                    title: t(`${KEY}.errorTitle`),
                    message:
                        isApiError(error) && error.status === 409
                            ? t(`${KEY}.conflict`)
                            : translateAdminApiError({
                                  error: error as Parameters<
                                      typeof translateAdminApiError
                                  >[0]['error'],
                                  t,
                                  fallback: t(`${KEY}.errorTitle`)
                              }),
                    variant: 'error'
                });
            }
        }
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
        onOpenChange: (next) => {
            if (!next) {
                setValidation(null);
                form.reset();
            }
            onOpenChange(next);
        }
    });

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent data-testid="grant-trial-days-dialog">
                <DialogHeader>
                    <DialogTitle>{t(`${KEY}.title`)}</DialogTitle>
                    <DialogDescription>
                        {t(
                            mode === 'extend'
                                ? `${KEY}.descriptionActive`
                                : `${KEY}.descriptionExpired`
                        )}
                    </DialogDescription>
                </DialogHeader>
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        form.handleSubmit();
                    }}
                    className="space-y-4"
                >
                    <form.Field name="days">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor={daysId}>{t(`${KEY}.daysLabel`)}</Label>
                                <Input
                                    id={daysId}
                                    type="number"
                                    min={1}
                                    max={365}
                                    step={1}
                                    required
                                    value={field.state.value}
                                    onChange={(event) =>
                                        field.handleChange(Number(event.target.value))
                                    }
                                    onBlur={field.handleBlur}
                                />
                                <p className="text-muted-foreground text-xs">
                                    {t(`${KEY}.daysHint`)}
                                </p>
                                {validation === 'days' ? (
                                    <p
                                        role="alert"
                                        className="text-destructive text-xs"
                                    >
                                        {t(`${KEY}.invalidDays`)}
                                    </p>
                                ) : null}
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="reason">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor={reasonId}>{t(`${KEY}.reasonLabel`)}</Label>
                                <Textarea
                                    id={reasonId}
                                    required
                                    maxLength={1000}
                                    value={field.state.value}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                    onBlur={field.handleBlur}
                                />
                                <p className="text-muted-foreground text-xs">
                                    {t(`${KEY}.reasonHint`)}
                                </p>
                                {validation === 'reason' ? (
                                    <p
                                        role="alert"
                                        className="text-destructive text-xs"
                                    >
                                        {t(`${KEY}.invalidReason`)}
                                    </p>
                                ) : null}
                            </div>
                        )}
                    </form.Field>
                    <form.Subscribe selector={(state) => state.values.days}>
                        {(days) => {
                            const valid = Number.isInteger(days) && days >= 1 && days <= 365;
                            if (!valid) return null;
                            const next =
                                mode === 'extend'
                                    ? new Date(new Date(currentEndsAt).getTime() + days * DAY_MS)
                                    : new Date(now.getTime() + days * DAY_MS);
                            return (
                                <p
                                    data-testid="grant-trial-days-summary"
                                    className="rounded-md bg-muted p-3 text-sm"
                                >
                                    {mode === 'extend'
                                        ? t(`${KEY}.summaryExtend`, {
                                              current: formatDate({ date: currentEndsAt, locale }),
                                              next: formatDate({ date: next, locale })
                                          })
                                        : t(`${KEY}.summaryReopen`, {
                                              next: formatDate({ date: next, locale })
                                          })}
                                </p>
                            );
                        }}
                    </form.Subscribe>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                            disabled={mutation.isPending}
                        >
                            {t(`${KEY}.cancel`)}
                        </Button>
                        <Button
                            type="submit"
                            disabled={mutation.isPending}
                        >
                            {mutation.isPending ? (
                                <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />
                            ) : null}
                            {t(`${KEY}.confirm`)}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
