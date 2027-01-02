import type { ContentModerationTerm } from '@repo/schemas';
import { PermissionEnum, updateContentModerationTermSchema } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import {
    useModerationTermDetail,
    useUpdateModerationTerm
} from '@/features/content-moderation/hooks/useModerationTermQuery';
import {
    buildModerationCategoryOptions,
    buildModerationTermKindOptions
} from '@/features/content-moderation/moderation-term-options';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { checkPayload, fieldErrorsText, refusalOr, SubmitNotice, useAppForm } from '@/lib/forms';

export const Route = createFileRoute('/_authed/plataforma/moderacion/terminos/$id_/edit')({
    component: ModerationTermEditPage,
    loader: async ({ params }) => ({ termId: params.id }),
    errorComponent: createErrorComponent('ModerationTerm'),
    pendingComponent: createPendingComponent()
});

function ModerationTermEditPage() {
    const { id } = Route.useParams();
    const { data: term, isLoading } = useModerationTermDetail(id);
    const { t } = useTranslations();

    if (isLoading) {
        return <div className="p-8 text-muted-foreground">{t('admin-common.states.loading')}</div>;
    }

    if (!term) {
        return (
            <div className="p-8 text-muted-foreground">
                {t('admin-entities.messages.error.notFound', {
                    entity: t('content-moderation.terms.singular')
                })}
            </div>
        );
    }

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.MODERATION_TERM_UPDATE]}>
            <ModerationTermEditForm
                id={id}
                term={term}
            />
        </RoutePermissionGuard>
    );
}

interface ModerationTermEditFormProps {
    readonly id: string;
    readonly term: ContentModerationTerm;
}

/**
 * Inner form component — only mounts once `term` is defined,
 * so the form receives the real server values as `defaultValues`
 * on first render and never needs a reset.
 */
function ModerationTermEditForm({ id, term }: ModerationTermEditFormProps) {
    const navigate = useNavigate();
    const updateMutation = useUpdateModerationTerm({ errorNotice: 'silent' });
    const { t } = useTranslations();

    // Derived from the schema this form validates against, so the selects can
    // never offer a value `safeParse` refuses. This screen hand-rolls its
    // Selects instead of going through EntityFormSection, so it was never
    // covered by the `config`/`typeConfig` typo — its hardcoded `self_harm`
    // option has been live the whole time (HOS-1068).
    const { options: kindOptions } = buildModerationTermKindOptions({ t });
    const { options: categoryOptions } = buildModerationCategoryOptions({ t });

    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .custom<{
                term: string;
                kind: 'word' | 'domain';
                category: ContentModerationTerm['category'];
                severity: number;
                enabled: boolean;
            }>()
            .superRefine(
                checkPayload({
                    schema: updateContentModerationTermSchema,
                    t: t as (key: string, params?: Record<string, unknown>) => string
                })
            )
            .transform((value) => updateContentModerationTermSchema.parse(value)),
        defaultValues: {
            term: term.term,
            kind: term.kind as 'word' | 'domain',
            category: term.category,
            severity: term.severity,
            enabled: term.enabled
        },
        resetOnSuccess: false,
        onSave: async (data) => {
            await updateMutation.mutateAsync({ id, data });
            await navigate({ to: `/plataforma/moderacion/terminos/${id}` });
        },
        onSaveError: ({ error }) =>
            refusalOr({ error, t, fallback: t('content-moderation.terms.messages.updateError') })
    });
    const saving = isSubmitting || updateMutation.isPending;

    return (
        <div className="space-y-6">
            <UnsavedChangesGuard
                isDirty={() =>
                    JSON.stringify(form.state.values) !== JSON.stringify(form.options.defaultValues)
                }
                isSaving={() => form.state.isSubmitting}
            />
            <h1 className="font-bold text-2xl">{t('content-moderation.terms.edit')}</h1>

            <Card>
                <CardHeader>
                    <CardTitle>{t('content-moderation.terms.edit')}</CardTitle>
                </CardHeader>
                <CardContent>
                    <form
                        {...formProps}
                        className="space-y-4"
                    >
                        <form.Field name="term">
                            {(field) => (
                                <div className="space-y-1">
                                    <label
                                        className="font-medium text-sm"
                                        htmlFor="term"
                                    >
                                        {t('content-moderation.terms.form.termLabel')}
                                    </label>
                                    <Input
                                        id="term"
                                        name="term"
                                        aria-invalid={Boolean(errors.term)}
                                        aria-describedby={errors.term ? 'term-error' : undefined}
                                        value={field.state.value}
                                        onChange={(e) => field.handleChange(e.target.value)}
                                        onBlur={field.handleBlur}
                                        placeholder={t(
                                            'content-moderation.terms.form.termPlaceholder'
                                        )}
                                    />
                                    {(errors.term ??
                                        fieldErrorsText({ errors: field.state.meta.errors })) && (
                                        <p
                                            id="term-error"
                                            className="text-destructive text-xs"
                                        >
                                            {errors.term ??
                                                fieldErrorsText({
                                                    errors: field.state.meta.errors
                                                })}
                                        </p>
                                    )}
                                </div>
                            )}
                        </form.Field>

                        <form.Field name="kind">
                            {(field) => (
                                <div className="space-y-1">
                                    <label
                                        className="font-medium text-sm"
                                        htmlFor="kind"
                                    >
                                        {t('content-moderation.terms.form.kindLabel')}
                                    </label>
                                    <Select
                                        value={field.state.value}
                                        onValueChange={(v) =>
                                            field.handleChange(v as 'word' | 'domain')
                                        }
                                    >
                                        <SelectTrigger
                                            id="kind"
                                            className="w-full"
                                            name="kind"
                                            aria-invalid={Boolean(errors.kind)}
                                            aria-describedby={
                                                errors.kind ? 'kind-error' : undefined
                                            }
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {kindOptions.map((option) => (
                                                <SelectItem
                                                    key={option.value}
                                                    value={option.value}
                                                >
                                                    {option.label}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {(errors.kind ??
                                        fieldErrorsText({ errors: field.state.meta.errors })) && (
                                        <p
                                            id="kind-error"
                                            className="text-destructive text-xs"
                                        >
                                            {errors.kind ??
                                                fieldErrorsText({
                                                    errors: field.state.meta.errors
                                                })}
                                        </p>
                                    )}
                                </div>
                            )}
                        </form.Field>

                        <form.Field name="category">
                            {(field) => (
                                <div className="space-y-1">
                                    <label
                                        className="font-medium text-sm"
                                        htmlFor="category"
                                    >
                                        {t('content-moderation.terms.form.categoryLabel')}
                                    </label>
                                    <Select
                                        value={field.state.value}
                                        onValueChange={(v) => field.handleChange(v as never)}
                                    >
                                        <SelectTrigger
                                            id="category"
                                            className="w-full"
                                            name="category"
                                            aria-invalid={Boolean(errors.category)}
                                            aria-describedby={
                                                errors.category ? 'category-error' : undefined
                                            }
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {categoryOptions.map((option) => (
                                                <SelectItem
                                                    key={option.value}
                                                    value={option.value}
                                                >
                                                    {option.label}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {(errors.category ??
                                        fieldErrorsText({ errors: field.state.meta.errors })) && (
                                        <p
                                            id="category-error"
                                            className="text-destructive text-xs"
                                        >
                                            {errors.category ??
                                                fieldErrorsText({
                                                    errors: field.state.meta.errors
                                                })}
                                        </p>
                                    )}
                                </div>
                            )}
                        </form.Field>

                        <form.Field name="severity">
                            {(field) => (
                                <div className="space-y-1">
                                    <label
                                        className="font-medium text-sm"
                                        htmlFor="severity"
                                    >
                                        {t('content-moderation.terms.form.severityLabel')}
                                    </label>
                                    <Input
                                        id="severity"
                                        name="severity"
                                        aria-invalid={Boolean(errors.severity)}
                                        aria-describedby={
                                            errors.severity ? 'severity-error' : undefined
                                        }
                                        type="number"
                                        min={0}
                                        max={1}
                                        step={0.1}
                                        value={field.state.value}
                                        onChange={(e) => field.handleChange(Number(e.target.value))}
                                        onBlur={field.handleBlur}
                                    />
                                    {(errors.severity ??
                                        fieldErrorsText({ errors: field.state.meta.errors })) && (
                                        <p
                                            id="severity-error"
                                            className="text-destructive text-xs"
                                        >
                                            {errors.severity ??
                                                fieldErrorsText({
                                                    errors: field.state.meta.errors
                                                })}
                                        </p>
                                    )}
                                </div>
                            )}
                        </form.Field>

                        <form.Field name="enabled">
                            {(field) => (
                                <div className="flex items-center gap-2">
                                    <input
                                        id="enabled"
                                        name="enabled"
                                        aria-invalid={Boolean(errors.enabled)}
                                        aria-describedby={
                                            errors.enabled ? 'enabled-error' : undefined
                                        }
                                        type="checkbox"
                                        checked={field.state.value}
                                        onChange={(e) => field.handleChange(e.target.checked)}
                                    />
                                    <label
                                        className="font-medium text-sm"
                                        htmlFor="enabled"
                                    >
                                        {t('content-moderation.terms.form.enabledLabel')}
                                    </label>
                                </div>
                            )}
                        </form.Field>

                        <SubmitNotice {...noticeProps} />
                        <div className="flex gap-2">
                            <Button
                                type="submit"
                                disabled={saving}
                            >
                                {saving
                                    ? t('admin-entities.messages.saving')
                                    : t('admin-entities.actions.save')}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() =>
                                    navigate({ to: `/plataforma/moderacion/terminos/${id}` })
                                }
                            >
                                {t('admin-entities.actions.cancel')}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}
