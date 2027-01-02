import type { TranslationKey } from '@repo/i18n';
import {
    type AdminReferralProgram,
    type AdminReferralProgramUpdate,
    AdminReferralProgramUpdateSchema,
    ReferralProgramValuesSchema
} from '@repo/schemas';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors/api-error';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import { adminLogger } from '@/utils/logger';
import { useRefereePromoCodes } from '../../billing-promo-codes/hooks/usePromoCodes';
import {
    describePromoCodeDraft,
    promoCodeToDraft
} from '../../billing-promo-codes/promo-code-draft';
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
                        program={query.data}
                        reload={async () => (await query.refetch()).data}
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
    /** The program's referee promo code id, or '' for none. */
    refereePromoCodeId: string;
};

function valuesOf(program: AdminReferralProgram): ProgramFormValues {
    return {
        rewardMonths: String(program.rewardMonths),
        holdDays: String(program.holdDays),
        annualCapMonths: String(program.annualCapMonths),
        cookieDays: String(program.cookieDays),
        enabled: program.enabled,
        refereePromoCodeId: program.refereePromoCodeId ?? ''
    };
}

function createProgramFormSchema({ baseline }: { readonly baseline: AdminReferralProgram }) {
    const number = z
        .string()
        .trim()
        .min(1, 'admin-billing.referrals.program.invalid')
        .transform(Number);
    return z
        .object({
            rewardMonths: number,
            holdDays: number,
            annualCapMonths: number,
            cookieDays: number,
            enabled: z.boolean(),
            refereePromoCodeId: z.string().transform((value) => value || null)
        })
        .transform((draft, ctx) => {
            const parsed = ReferralProgramValuesSchema.safeParse(draft);
            if (parsed.success) return parsed.data;
            // The shared rules answer in English; the field keeps the screen's own sentence.
            for (const { path } of parsed.error.issues) {
                ctx.issues.push({
                    code: 'custom',
                    path: [...path],
                    message: 'admin-billing.referrals.program.invalid',
                    input: draft
                });
            }
            return z.NEVER;
        })
        .transform((current, ctx): AdminReferralProgramUpdate => {
            const changed = Object.fromEntries(
                Object.entries(current).filter(
                    ([name, value]) => baseline[name as keyof typeof current] !== value
                )
            );
            if (Object.keys(changed).length === 0) {
                ctx.issues.push({
                    code: 'custom',
                    message: 'admin-billing.referrals.program.noChanges',
                    input: current
                });
                return z.NEVER;
            }
            return { ...changed, expectedUpdatedAt: baseline.updatedAt };
        })
        .pipe(AdminReferralProgramUpdateSchema);
}

/**
 * The editable form. `baseline` is the program the editor started from, and its
 * `updatedAt` is what a save sends as `expectedUpdatedAt`. A background refetch
 * only replaces the baseline while the form is pristine, so it never discards
 * typed values and never hides a concurrent edit (the save answers 409 instead).
 */
function ReferralProgramForm({
    program,
    reload
}: {
    readonly program: AdminReferralProgram;
    readonly reload: () => Promise<AdminReferralProgram | undefined>;
}) {
    const { t, tPlural, locale } = useTranslations();
    const { addToast } = useToast();
    const mutation = useUpdateReferralProgramMutation();
    const refereeCodes = useRefereePromoCodes();
    const [baseline, setBaseline] = useState(program);
    const key = (value: string) => t(value as TranslationKey);

    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: createProgramFormSchema({ baseline }),
        resetOnSuccess: false,
        defaultValues: valuesOf(program),
        onSave: async (body) => {
            const saved = await mutation.mutateAsync(body);
            setBaseline(saved);
            form.reset(valuesOf(saved));
            addToast({
                title: key('admin-billing.referrals.toasts.programSavedTitle'),
                message: key('admin-billing.referrals.toasts.programSavedMessage'),
                variant: 'success'
            });
        },
        onSaveError: ({ error }) => {
            adminLogger.error('[ReferralProgramForm] Failed to save the program', { error });
            const reason = isApiError(error)
                ? (error.body as { error?: { reason?: unknown } } | undefined)?.error?.reason
                : undefined;
            if (reason === 'REFERRAL_PROGRAM_STALE') {
                void reload()
                    .then((fresh) => {
                        if (fresh) {
                            setBaseline(fresh);
                            form.reset(valuesOf(fresh));
                        }
                    })
                    .catch((reloadError: unknown) =>
                        adminLogger.error('[ReferralProgramForm] Failed to reload', { reloadError })
                    );
            }
            return referralRejectionLabel({ reason, t: key });
        }
    });

    useEffect(() => {
        if (program.updatedAt !== baseline.updatedAt && !form.state.isDirty) {
            setBaseline(program);
            form.reset(valuesOf(program));
        }
    }, [program, baseline, form]);

    return (
        <form
            className="space-y-4"
            data-testid="referral-program-form"
            {...formProps}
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
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(props) => (
                                    <Input
                                        {...props}
                                        id={`referral-program-${name}`}
                                        data-testid={`referral-program-${name}`}
                                        type="number"
                                        min={name === 'holdDays' ? 0 : 1}
                                        step={1}
                                        value={field.state.value}
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    />
                                )}
                            </FieldNotice>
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
            <form.Field name="refereePromoCodeId">
                {(field) => {
                    const open = refereeCodes.data?.open ?? [];
                    const selected = refereeCodes.data?.all.find(
                        (code) => code.id === field.state.value
                    );
                    const selectedIsOpen = open.some((code) => code.id === field.state.value);
                    return (
                        <div className="space-y-1">
                            <Label htmlFor="referral-program-refereePromoCodeId">
                                {key('admin-billing.referrals.program.refereePromoCodeId')}
                            </Label>
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(props) => (
                                    <select
                                        {...props}
                                        id="referral-program-refereePromoCodeId"
                                        data-testid="referral-program-refereePromoCodeId"
                                        className="h-10 w-full rounded-md border bg-background px-3"
                                        disabled={refereeCodes.isLoading}
                                        value={field.state.value}
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    >
                                        <option value="">
                                            {key(
                                                'admin-billing.referrals.program.refereePromoCodeNone'
                                            )}
                                        </option>
                                        {field.state.value !== '' && !selectedIsOpen ? (
                                            <option value={field.state.value}>
                                                {t(
                                                    'admin-billing.referrals.program.refereePromoCodeClosed' as TranslationKey,
                                                    { code: selected?.code ?? field.state.value }
                                                )}
                                            </option>
                                        ) : null}
                                        {open.map((code) => (
                                            <option
                                                key={code.id}
                                                value={code.id}
                                            >
                                                {code.code}
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </FieldNotice>
                            {selected ? (
                                <p
                                    data-testid="referral-program-refereePromoCodeEffect"
                                    className="text-sm"
                                >
                                    {
                                        describePromoCodeDraft({
                                            draft: promoCodeToDraft({ promoCode: selected }),
                                            locale,
                                            t: key,
                                            tPlural: (k, count, params) => tPlural(k, count, params)
                                        }).effect
                                    }
                                </p>
                            ) : null}
                            <p className="text-muted-foreground text-xs">
                                {key('admin-billing.referrals.program.refereePromoCodeHint')}
                            </p>
                            {refereeCodes.isError ? (
                                <p role="alert">
                                    {key('admin-billing.referrals.program.refereePromoCodesError')}
                                </p>
                            ) : null}
                        </div>
                    );
                }}
            </form.Field>
            <SubmitNotice {...noticeProps} />
            <p className="text-muted-foreground text-xs">
                {t('admin-billing.referrals.program.updatedAt' as TranslationKey, {
                    date: new Intl.DateTimeFormat(locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        hourCycle: 'h23'
                    }).format(new Date(baseline.updatedAt))
                })}
            </p>
            <Button
                type="submit"
                data-testid="referral-program-save"
                disabled={isSubmitting || mutation.isPending}
            >
                {key('admin-billing.referrals.program.save')}
            </Button>
        </form>
    );
}
