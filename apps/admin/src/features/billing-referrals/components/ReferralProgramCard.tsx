import type { TranslationKey } from '@repo/i18n';
import { type AdminReferralProgram, ReferralProgramValuesSchema } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors/api-error';
import { adminLogger } from '@/utils/logger';
import { useReferralProgram, useUpdateReferralProgramMutation } from '../hooks/useReferrals';
import { referralRejectionLabel } from '../referral-labels';

const NUMBER_FIELDS = ['rewardMonths', 'holdDays', 'annualCapMonths', 'cookieDays'] as const;

/** Loads the program row and renders the editable form once it is there. */
export function ReferralProgramCard() {
    const { t } = useTranslations();
    const query = useReferralProgram();
    const key = (value: string) => t(value as TranslationKey);
    return (
        <Card data-testid="referral-program-card">
            <CardHeader>
                <CardTitle>{key('admin-billing.referrals.program.title')}</CardTitle>
                <CardDescription>
                    {key('admin-billing.referrals.program.description')}
                </CardDescription>
            </CardHeader>
            <CardContent>
                {query.isLoading ? <p>{key('admin-billing.referrals.program.loading')}</p> : null}
                {query.isError ? (
                    <div role="alert">
                        <p>{key('admin-billing.referrals.program.loadError')}</p>
                        <Button
                            variant="outline"
                            onClick={() => void query.refetch()}
                        >
                            {key('admin-billing.referrals.retry')}
                        </Button>
                    </div>
                ) : null}
                {query.data ? (
                    <ReferralProgramForm
                        key={query.data.updatedAt}
                        program={query.data}
                    />
                ) : null}
            </CardContent>
        </Card>
    );
}

type ProgramFormValues = {
    rewardMonths: string;
    holdDays: string;
    annualCapMonths: string;
    cookieDays: string;
    enabled: boolean;
};

function ReferralProgramForm({ program }: { readonly program: AdminReferralProgram }) {
    const { t, locale } = useTranslations();
    const { addToast } = useToast();
    const mutation = useUpdateReferralProgramMutation();
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const key = (value: string) => t(value as TranslationKey);

    const form = useForm<ProgramFormValues>({
        defaultValues: {
            rewardMonths: String(program.rewardMonths),
            holdDays: String(program.holdDays),
            annualCapMonths: String(program.annualCapMonths),
            cookieDays: String(program.cookieDays),
            enabled: program.enabled
        },
        onSubmit: async ({ value }) => {
            setErrorMessage(null);
            const parsed = ReferralProgramValuesSchema.safeParse({
                rewardMonths: Number(value.rewardMonths),
                holdDays: Number(value.holdDays),
                annualCapMonths: Number(value.annualCapMonths),
                cookieDays: Number(value.cookieDays),
                enabled: value.enabled
            });
            if (!parsed.success || NUMBER_FIELDS.some((name) => value[name].trim() === '')) {
                setErrorMessage(key('admin-billing.referrals.program.invalid'));
                return;
            }
            try {
                await mutation.mutateAsync(parsed.data);
                addToast({
                    title: key('admin-billing.referrals.toasts.programSaved'),
                    message: key('admin-billing.referrals.toasts.programSaved'),
                    variant: 'success'
                });
            } catch (error) {
                adminLogger.error('[ReferralProgramForm] Failed to save the program', { error });
                const reason = isApiError(error)
                    ? (error.body as { error?: { reason?: unknown } } | undefined)?.error?.reason
                    : undefined;
                setErrorMessage(referralRejectionLabel({ reason, t: key }));
            }
        }
    });

    return (
        <form
            className="space-y-4"
            data-testid="referral-program-form"
            noValidate
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
        >
            {NUMBER_FIELDS.map((name) => (
                <form.Field
                    key={name}
                    name={name}
                >
                    {(field) => (
                        <div className="space-y-1">
                            <Label htmlFor={`referral-program-${name}`}>
                                {key(`admin-billing.referrals.program.${name}`)}
                            </Label>
                            <Input
                                id={`referral-program-${name}`}
                                data-testid={`referral-program-${name}`}
                                type="number"
                                min={name === 'holdDays' ? 0 : 1}
                                step={1}
                                value={field.state.value}
                                onChange={(event) => field.handleChange(event.target.value)}
                            />
                        </div>
                    )}
                </form.Field>
            ))}
            <form.Field name="enabled">
                {(field) => (
                    <label className="flex items-center gap-2 text-sm">
                        <input
                            type="checkbox"
                            data-testid="referral-program-enabled"
                            checked={field.state.value}
                            onChange={(event) => field.handleChange(event.target.checked)}
                        />
                        {key('admin-billing.referrals.program.enabled')}
                    </label>
                )}
            </form.Field>
            {errorMessage ? <p role="alert">{errorMessage}</p> : null}
            <p className="text-muted-foreground text-xs">
                {key('admin-billing.referrals.program.updatedAt').replace(
                    '{{date}}',
                    new Intl.DateTimeFormat(locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                    }).format(new Date(program.updatedAt))
                )}
            </p>
            <Button
                type="submit"
                data-testid="referral-program-save"
                disabled={mutation.isPending}
            >
                {key('admin-billing.referrals.program.save')}
            </Button>
        </form>
    );
}
