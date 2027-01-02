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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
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
import { SubmitNotice, useAppForm } from '@/lib/forms';

const USER_FIELDS = ['forceOnUserIds', 'forceOffUserIds'] as const;
const sameMembers = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((value) => b.includes(value));

/** The fields whose error is written next to their control. */
const FIELDS_WITH_SLOT: readonly string[] = [
    'key',
    'description',
    'reason',
    'forceOnUserIds',
    'forceOffUserIds',
    '_form'
];

/** What is left for the submit notice, so no error of the API goes unseen. */
function errorsWithoutSlot(
    errors: Readonly<Record<string, string>> | undefined
): Readonly<Record<string, string>> | undefined {
    const left = Object.entries(errors ?? {}).filter(([name]) => !FIELDS_WITH_SLOT.includes(name));
    return left.length > 0 ? Object.fromEntries(left) : undefined;
}

/** Creates a flag or edits its configuration without touching the emergency cut. */
export function FeatureFlagForm({ flag }: { readonly flag?: FeatureFlagAdmin }) {
    const { t } = useTranslations();
    const text = (key: string) => t(`admin-pages.featureFlags.${key}` as TranslationKey);
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [keyTaken, setKeyTaken] = useState(false);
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
    /** Builds the request body, or reports what blocks the save on its own field. */
    const schema = z
        .object({
            key: z.string(),
            description: z.string(),
            enabled: z.boolean(),
            forceOnUserIds: z.array(z.string()),
            forceOffUserIds: z.array(z.string()),
            enabledForRoles: z.array(z.enum(RoleEnum)),
            reason: z.string()
        })
        .transform((value, ctx): FeatureFlagCreateHttp | FeatureFlagUpdateHttp => {
            const block = (path: string[], message: string) => {
                ctx.issues.push({ code: 'custom', input: value, path, message: text(message) });
            };
            const global = getFeatureFlagDefinition({ key: value.key })?.scope === 'global';
            if (!global && value.forceOffUserIds.some((id) => value.forceOnUserIds.includes(id))) {
                block(['forceOffUserIds'], 'form.overlap');
                return z.NEVER;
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
                for (const issue of result.error.issues) {
                    switch (issue.path[0]) {
                        case 'key':
                            block(['key'], 'form.keyError');
                            break;
                        case 'description':
                            block(['description'], 'form.descriptionError');
                            break;
                        case 'reason':
                            block(['reason'], 'form.reasonError');
                            break;
                        default:
                            block([], 'form.invalid');
                    }
                }
                return z.NEVER;
            }
            if (flag && Object.keys(result.data).every((name) => name === 'reason')) {
                block([], 'form.unchanged');
                return z.NEVER;
            }
            return result.data;
        });
    const { form, formProps, noticeProps, errors } = useAppForm({
        schema,
        defaultValues: initial,
        resetOnSuccess: false,
        onSave: async (body) => {
            setKeyTaken(false);
            await save.mutateAsync(body);
            if (flag) void queryClient.invalidateQueries({ queryKey: ['feature-flag', flag.id] });
            void queryClient.invalidateQueries({ queryKey: ['feature-flags'] });
            void navigate({ to: '/plataforma/flags' });
        },
        onSaveError: ({ error }) => {
            if (
                !flag &&
                error instanceof ApiError &&
                error.status === 409 &&
                String(error.code) === 'ALREADY_EXISTS'
            ) {
                setKeyTaken(true);
                // The key field says it: no second notice next to the buttons.
                return '';
            }
            return translateRefusalReason({ error, t, fallback: text('dialog.error') });
        }
    });
    const errorOf = (name: string): string | undefined =>
        errors[name] ?? (name === 'key' && keyTaken ? text('form.duplicate') : undefined);
    const fieldError = (name: string) =>
        errorOf(name) && (
            <p
                id={`flag-${name}-error`}
                role="alert"
                className="text-destructive text-sm"
            >
                {errorOf(name)}
            </p>
        );

    return (
        <div className="container mx-auto max-w-4xl space-y-6 py-8">
            <h1 className="font-bold text-3xl">{text(flag ? 'form.edit' : 'create')}</h1>
            <form
                {...formProps}
                className="space-y-6"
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
                                    aria-invalid={!!errorOf('key')}
                                    aria-describedby={errorOf('key') ? 'flag-key-error' : undefined}
                                    onChange={(event) => {
                                        setKeyTaken(false);
                                        field.handleChange(event.target.value);
                                    }}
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
                                                    error={errors[name]}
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
                {fieldError('_form')}
                {/* The save failure, and any error of a field that has no slot of its own. */}
                <SubmitNotice
                    {...noticeProps}
                    errors={errorsWithoutSlot(noticeProps.errors)}
                />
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
