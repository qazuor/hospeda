/**
 * "Dar días" dialog of the admin trial card (HOS-2966 §8): days (1..365) and a
 * mandatory reason, with a summary line computed in the client. It extends a
 * running trial or reopens an expired one, through `useGrantTrialDaysMutation`.
 */

import { formatDate } from '@repo/i18n';
import { LoaderIcon } from '@repo/icons';
import {
    ADMIN_REOPEN_TRIAL_MAX_DAYS,
    AdminReopenTrialRequestSchema,
    type SubscribeDestinationVerticalSchema
} from '@repo/schemas';
import { useId } from 'react';
import { z } from 'zod';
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
import { isApiError } from '@/lib/errors';
import { SubmitNotice, useAppForm } from '@/lib/forms';

const DAY_MS = 86_400_000;
const KEY = 'admin-pages.access.users.trialSummary.grantDays' as const;

// Keep the server rules and transforms, replacing their default Zod prose with panel copy.
function localizedField<Input, Output>({
    schema,
    message
}: {
    readonly schema: z.ZodType<Output, Input>;
    readonly message: string;
}) {
    return z.transform((value: Input, ctx) => {
        const parsed = schema.safeParse(value);
        if (parsed.success) return parsed.data;
        ctx.issues.push({ code: 'custom', message, input: value });
        return z.NEVER;
    });
}

const GrantTrialDaysFormSchema = z.object({
    days: localizedField({
        schema: AdminReopenTrialRequestSchema.shape.days,
        message: `${KEY}.invalidDays`
    }),
    reason: localizedField({
        schema: AdminReopenTrialRequestSchema.shape.reason,
        message: `${KEY}.invalidReason`
    })
});

/** Props of {@link GrantTrialDaysDialog}. */
export interface GrantTrialDaysDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly userId: string;
    /** Name of the account that receives the days. */
    readonly userName: string;
    readonly vertical: (typeof SubscribeDestinationVerticalSchema.options)[number];
    /** `extend` for a running trial, `reopen` for an expired one. */
    readonly mode: GrantTrialDaysMode;
    /** The trial's current end (ISO). */
    readonly currentEndsAt: string;
    /** The instant the summary line is computed against. */
    readonly now: Date;
}

/** Dialog that grants trial days by extending or reopening. */
export function GrantTrialDaysDialog(props: GrantTrialDaysDialogProps) {
    return props.open ? <OpenGrantTrialDaysDialog {...props} /> : null;
}

function OpenGrantTrialDaysDialog({
    open,
    onOpenChange,
    userId,
    userName,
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
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: GrantTrialDaysFormSchema,
        defaultValues: { days: 30, reason: '' },
        onSave: async ({ days, reason }) => {
            const result = await mutation.mutateAsync({ userId, vertical, mode, days, reason });
            addToast({
                title: t(`${KEY}.successTitle`),
                message: t(`${KEY}.successMessage`, {
                    date: formatDate({ date: result.endsAt, locale })
                }),
                variant: 'success'
            });
            onOpenChange(false);
        },
        onSaveError: ({ error }) =>
            isApiError(error) && error.status === 409 ? t(`${KEY}.conflict`) : undefined
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
        isPending: isSubmitting,
        onOpenChange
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
                        <span className="mt-2 block font-medium">{userName}</span>
                    </DialogDescription>
                </DialogHeader>
                <form
                    {...formProps}
                    className="space-y-4"
                >
                    <SubmitNotice {...noticeProps} />
                    <form.Field name="days">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor={daysId}>{t(`${KEY}.daysLabel`)}</Label>
                                <Input
                                    id={daysId}
                                    name={field.name}
                                    type="number"
                                    min={1}
                                    max={ADMIN_REOPEN_TRIAL_MAX_DAYS}
                                    step={1}
                                    required
                                    value={field.state.value}
                                    onChange={(event) =>
                                        field.handleChange(Number(event.target.value))
                                    }
                                    onBlur={field.handleBlur}
                                    aria-invalid={Boolean(errors.days)}
                                    aria-describedby={errors.days ? `${daysId}-error` : undefined}
                                />
                                <p className="text-muted-foreground text-xs">
                                    {t(`${KEY}.daysHint`)}
                                </p>
                                {errors.days && (
                                    <p
                                        id={`${daysId}-error`}
                                        className="text-destructive text-xs"
                                    >
                                        {errors.days}
                                    </p>
                                )}
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="reason">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor={reasonId}>{t(`${KEY}.reasonLabel`)}</Label>
                                <Textarea
                                    id={reasonId}
                                    name={field.name}
                                    required
                                    maxLength={1000}
                                    value={field.state.value}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                    onBlur={field.handleBlur}
                                    aria-invalid={Boolean(errors.reason)}
                                    aria-describedby={
                                        errors.reason ? `${reasonId}-error` : undefined
                                    }
                                />
                                <p className="text-muted-foreground text-xs">
                                    {t(`${KEY}.reasonHint`)}
                                </p>
                                {errors.reason && (
                                    <p
                                        id={`${reasonId}-error`}
                                        className="text-destructive text-xs"
                                    >
                                        {errors.reason}
                                    </p>
                                )}
                            </div>
                        )}
                    </form.Field>
                    <form.Subscribe selector={(state) => state.values.days}>
                        {(days) => {
                            const valid =
                                AdminReopenTrialRequestSchema.shape.days.safeParse(days).success;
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
                            disabled={isSubmitting}
                        >
                            {t(`${KEY}.cancel`)}
                        </Button>
                        <Button
                            type="submit"
                            disabled={isSubmitting}
                        >
                            {isSubmitting ? (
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
