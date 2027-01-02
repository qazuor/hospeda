import type { TranslationKey } from '@repo/i18n';
import {
    type FeatureFlagAdmin,
    FeatureFlagAdminSchema,
    type FeatureFlagCreateHttp,
    FeatureFlagCreateHttpSchema,
    type FeatureFlagUpdateHttp,
    FeatureFlagUpdateHttpSchema,
    getFeatureFlagDefinition,
    RoleEnum
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { UserSelectField } from '@/components/entity-form/fields/entity-selects/UserSelectField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { buildRoleLabelKey } from '@/features/users/utils/role-label';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi } from '@/lib/api/client';
import { ApiError, translateRefusalReason } from '@/lib/errors';

const USER_FIELDS = ['forceOnUserIds', 'forceOffUserIds'] as const;
const sameMembers = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((value) => b.includes(value));

/** Creates a flag or edits its configuration without touching the emergency cut. */
export function FeatureFlagForm({ flag }: { readonly flag?: FeatureFlagAdmin }) {
    const { t } = useTranslations();
    const text = (key: string) => t(`admin-pages.featureFlags.${key}` as TranslationKey);
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [failure, setFailure] = useState('');
    // Fixed when the form opens: a reload while editing must not turn an untouched field into a
    // change that overwrites what someone else saved.
    const [initial] = useState(() => ({
        key: flag?.key ?? '',
        description: flag?.description ?? '',
        enabled: flag?.enabled ?? false,
        forceOnUserIds: flag?.forceOnUserIds ?? [],
        forceOffUserIds: flag?.forceOffUserIds ?? [],
        enabledForRoles: flag?.enabledForRoles ?? ([] as RoleEnum[]),
        reason: ''
    }));
    const save = useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async (body: FeatureFlagCreateHttp | FeatureFlagUpdateHttp) => {
            if (flag) {
                return fetchApi({
                    path: `/api/v1/admin/feature-flags/${flag.id}`,
                    method: 'PATCH',
                    body,
                    schema: FeatureFlagAdminSchema
                });
            }
            return fetchApi({
                path: '/api/v1/admin/feature-flags',
                method: 'POST',
                body,
                schema: FeatureFlagAdminSchema
            });
        }
    });
    const form = useForm({
        defaultValues: initial,
        onSubmit: async ({ value }) => {
            setErrors({});
            setFailure('');
            const global = getFeatureFlagDefinition({ key: value.key })?.scope === 'global';
            if (!global && value.forceOffUserIds.some((id) => value.forceOnUserIds.includes(id))) {
                setErrors({ forceOffUserIds: 'form.overlap' });
                return;
            }
            const description = value.description.trim();
            const audience = global
                ? {}
                : {
                      ...(!flag || !sameMembers(value.forceOnUserIds, initial.forceOnUserIds)
                          ? { forceOnUserIds: value.forceOnUserIds }
                          : {}),
                      ...(!flag || !sameMembers(value.forceOffUserIds, initial.forceOffUserIds)
                          ? { forceOffUserIds: value.forceOffUserIds }
                          : {}),
                      ...(!flag || !sameMembers(value.enabledForRoles, initial.enabledForRoles)
                          ? { enabledForRoles: value.enabledForRoles }
                          : {})
                  };
            const result = flag
                ? FeatureFlagUpdateHttpSchema.safeParse({
                      ...audience,
                      ...(value.description !== initial.description && { description }),
                      ...(value.enabled !== initial.enabled && { enabled: value.enabled }),
                      ...(value.reason.trim() && { reason: value.reason.trim() })
                  })
                : FeatureFlagCreateHttpSchema.safeParse({
                      ...audience,
                      key: value.key,
                      description,
                      enabled: value.enabled
                  });
            if (!result.success) {
                const messages: Record<string, string> = {};
                for (const issue of result.error.issues) {
                    switch (issue.path[0]) {
                        case 'key':
                            messages.key = 'form.keyError';
                            break;
                        case 'description':
                            messages.description = 'form.descriptionError';
                            break;
                        case 'reason':
                            messages.reason = 'form.reasonError';
                            break;
                        default:
                            messages.form = 'form.invalid';
                    }
                }
                setErrors(messages);
                return;
            }
            if (flag && Object.keys(result.data).every((name) => name === 'reason')) {
                setErrors({ form: 'form.unchanged' });
                return;
            }
            try {
                await save.mutateAsync(result.data);
            } catch (error) {
                if (
                    !flag &&
                    error instanceof ApiError &&
                    error.status === 409 &&
                    String(error.code) === 'ALREADY_EXISTS'
                ) {
                    setErrors({ key: 'form.duplicate' });
                } else {
                    setFailure(
                        translateRefusalReason({ error, t, fallback: text('dialog.error') })
                    );
                }
                return;
            }
            if (flag) void queryClient.invalidateQueries({ queryKey: ['feature-flag', flag.id] });
            void queryClient.invalidateQueries({ queryKey: ['feature-flags'] });
            void navigate({ to: '/plataforma/flags' });
        }
    });
    const fieldError = (name: string) =>
        errors[name] && (
            <p
                id={`flag-${name}-error`}
                role="alert"
                className="text-destructive text-sm"
            >
                {text(errors[name])}
            </p>
        );

    return (
        <div className="container mx-auto max-w-4xl space-y-6 py-8">
            <h1 className="font-bold text-3xl">{text(flag ? 'form.edit' : 'create')}</h1>
            <form
                className="space-y-6"
                onSubmit={(event) => {
                    event.preventDefault();
                    void form.handleSubmit();
                }}
            >
                <fieldset
                    disabled={save.isPending}
                    className="space-y-4"
                >
                    <form.Field name="key">
                        {(field) => (
                            <div>
                                <Label htmlFor="flag-key">{text('form.key')}</Label>
                                <Input
                                    id="flag-key"
                                    readOnly={!!flag}
                                    value={field.state.value}
                                    aria-invalid={!!errors.key}
                                    aria-describedby={errors.key ? 'flag-key-error' : undefined}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                />
                                {fieldError('key')}
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="description">
                        {(field) => (
                            <div>
                                <Label htmlFor="flag-description">{text('form.description')}</Label>
                                <Textarea
                                    id="flag-description"
                                    value={field.state.value}
                                    aria-invalid={!!errors.description}
                                    aria-describedby={
                                        errors.description ? 'flag-description-error' : undefined
                                    }
                                    onChange={(event) => field.handleChange(event.target.value)}
                                />
                                {fieldError('description')}
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="enabled">
                        {(field) => (
                            <div className="flex items-center gap-2">
                                <Switch
                                    id="flag-enabled"
                                    checked={field.state.value}
                                    onCheckedChange={field.handleChange}
                                />
                                <Label htmlFor="flag-enabled">{text('form.enabled')}</Label>
                            </div>
                        )}
                    </form.Field>
                    <form.Subscribe selector={(state) => state.values.key}>
                        {(key) =>
                            getFeatureFlagDefinition({ key })?.scope === 'global' ? (
                                <p>{text('form.global')}</p>
                            ) : (
                                <>
                                    {USER_FIELDS.map((name) => (
                                        <form.Field
                                            key={name}
                                            name={name}
                                        >
                                            {(field) => (
                                                <UserSelectField
                                                    config={{
                                                        id: name,
                                                        type: FieldTypeEnum.USER_SELECT,
                                                        label: text(`form.${name}`),
                                                        typeConfig: { multiple: true }
                                                    }}
                                                    value={field.state.value}
                                                    error={
                                                        errors[name]
                                                            ? text(errors[name])
                                                            : undefined
                                                    }
                                                    onChange={(value) =>
                                                        field.handleChange(
                                                            Array.isArray(value) ? value : []
                                                        )
                                                    }
                                                />
                                            )}
                                        </form.Field>
                                    ))}
                                    <form.Field name="enabledForRoles">
                                        {(field) => (
                                            <fieldset className="grid gap-2 sm:grid-cols-3">
                                                <legend>{text('form.enabledForRoles')}</legend>
                                                {Object.values(RoleEnum).map((role) => (
                                                    <label
                                                        key={role}
                                                        className="flex items-center gap-2"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={field.state.value.includes(
                                                                role
                                                            )}
                                                            onChange={(event) =>
                                                                field.handleChange(
                                                                    event.target.checked
                                                                        ? [
                                                                              ...field.state.value,
                                                                              role
                                                                          ]
                                                                        : field.state.value.filter(
                                                                              (current) =>
                                                                                  current !== role
                                                                          )
                                                                )
                                                            }
                                                        />
                                                        {t(buildRoleLabelKey({ role }))}
                                                    </label>
                                                ))}
                                            </fieldset>
                                        )}
                                    </form.Field>
                                </>
                            )
                        }
                    </form.Subscribe>
                    {flag && (
                        <form.Field name="reason">
                            {(field) => (
                                <div>
                                    <Label htmlFor="flag-reason">{text('form.reason')}</Label>
                                    <Textarea
                                        id="flag-reason"
                                        value={field.state.value}
                                        aria-invalid={!!errors.reason}
                                        aria-describedby={
                                            errors.reason ? 'flag-reason-error' : undefined
                                        }
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    />
                                    {fieldError('reason')}
                                </div>
                            )}
                        </form.Field>
                    )}
                </fieldset>
                {fieldError('form')}
                {failure && (
                    <p
                        role="alert"
                        className="text-destructive text-sm"
                    >
                        {failure}
                    </p>
                )}
                <div className="flex gap-3">
                    <Button
                        type="submit"
                        disabled={save.isPending}
                    >
                        {text('form.save')}
                    </Button>
                    <Button
                        asChild
                        variant="outline"
                    >
                        <Link to="/plataforma/flags">{text('form.cancel')}</Link>
                    </Button>
                </div>
            </form>
        </div>
    );
}
