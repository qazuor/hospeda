/**
 * My Profile Page Route
 *
 * Editable profile form (SPEC-096 / REQ-096-31, T-055).
 *
 * Validates input against `ProfileEditSchema` from `@repo/schemas` and
 * submits via `useUpdateUserProfile`, which PATCHes
 * `/api/v1/admin/users/{id}` mapping flat profile-edit fields onto the
 * nested user shape (top-level for displayName/firstName/lastName/phone,
 * `profile.bio` and `profile.avatarUrl`).
 */

import { LoaderIcon, MailIcon, UserIcon } from '@repo/icons';
import { type ProfileEditInput, ProfileEditSchema, type UserProtected } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { MainPageLayout } from '@/components/layout/MainPageLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useUserDisplayName, useUserInitials } from '@/hooks/use-auth';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useUpdateUserProfile, useUserProfile } from '@/hooks/use-user-profile';
import { describeError } from '@/lib/errors';
import { checkPayload, fieldErrorText, refusalOr, SubmitNotice, useAppForm } from '@/lib/forms';
import { ProfileHeaderCard } from './-components/ProfileHeaderCard';

export const Route = createFileRoute('/_authed/cuenta/perfil')({
    component: MyProfilePage
});

/**
 * Build initial form values from the loaded profile, falling back to
 * empty strings so the form is fully controlled.
 */
function buildInitialValues(profile: UserProtected | undefined): ProfileEditInput {
    return {
        displayName: profile?.displayName ?? '',
        firstName: profile?.firstName ?? '',
        lastName: profile?.lastName ?? '',
        bio: profile?.profile?.bio ?? '',
        avatarUrl: profile?.profile?.avatar ?? '',
        phone: profile?.phone ?? ''
    };
}

/** The message under a field, when it has an error to show. */
function FieldError({
    id,
    notice,
    errors
}: {
    readonly id: string;
    /** Message of the last blocked save. */
    readonly notice?: string;
    readonly errors: unknown;
}) {
    const text = notice ?? fieldErrorText({ errors });
    return text ? (
        <p
            id={`${id}-error`}
            className="mt-1 text-destructive text-xs"
        >
            {text}
        </p>
    ) : null;
}

function MyProfilePage() {
    const { t } = useTranslations();
    const { user: authUser } = useAuthContext();
    const displayName = useUserDisplayName();
    const initials = useUserInitials();
    const { addToast } = useToast();

    const userId = authUser?.id;
    const { data: profile, isLoading, error, refetch } = useUserProfile({ userId });

    const updateMutation = useUpdateUserProfile({ userId });

    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .custom<ProfileEditInput>()
            .superRefine(
                checkPayload({
                    schema: ProfileEditSchema,
                    t: t as (key: string, params?: Record<string, unknown>) => string
                })
            )
            .transform((value) => ProfileEditSchema.parse(value)),
        defaultValues: buildInitialValues(profile),
        resetOnSuccess: false,
        onSave: async (data) => {
            await updateMutation.mutateAsync(data);
            addToast({ message: t('admin-pages.profile.saveSuccess'), variant: 'success' });
        },
        onSaveError: ({ error }) =>
            refusalOr({ error, t, fallback: t('admin-pages.profile.saveError') })
    });

    if (isLoading) {
        return (
            <MainPageLayout title={t('ui.pages.myProfile')}>
                <div className="mx-auto max-w-4xl space-y-6">
                    {[1, 2, 3].map((i) => (
                        <div
                            key={`skeleton-${String(i)}`}
                            className="h-48 animate-pulse rounded-lg bg-muted"
                        />
                    ))}
                </div>
            </MainPageLayout>
        );
    }

    if (error) {
        return (
            <MainPageLayout title={t('ui.pages.myProfile')}>
                <div className="mx-auto max-w-4xl">
                    <Card>
                        <CardContent className="py-12 text-center">
                            <p className="mb-2 font-medium text-destructive">
                                {t('admin-pages.profile.loadError')}
                            </p>
                            <p className="mb-4 text-muted-foreground text-sm">
                                {describeError({
                                    error,
                                    t,
                                    fallback: t('common.apiError.GENERIC')
                                })}
                            </p>
                            <Button
                                variant="outline"
                                onClick={() => refetch()}
                            >
                                {t('admin-pages.profile.retry')}
                            </Button>
                        </CardContent>
                    </Card>
                </div>
            </MainPageLayout>
        );
    }

    const avatarUrl = authUser?.avatar ?? profile?.profile?.avatar;
    const email = authUser?.email ?? profile?.email;
    const emailVerified = authUser?.emailVerified ?? false;
    // HOS-296: the account holds a SET of roles, not a single scalar. Prefer
    // the live session's roles (authUser) and fall back to the fetched
    // profile's roles only when the session hasn't resolved them yet.
    const roles =
        authUser?.roles && authUser.roles.length > 0 ? authUser.roles : (profile?.roles ?? []);

    const isSaving = isSubmitting || updateMutation.isPending;

    return (
        <MainPageLayout title={t('ui.pages.myProfile')}>
            <div className="mx-auto max-w-4xl space-y-6">
                <ProfileHeaderCard
                    avatarUrl={avatarUrl}
                    displayName={displayName}
                    initials={initials}
                    email={email}
                    emailVerified={emailVerified}
                    roles={roles}
                />

                {/* Profile edit form */}
                <form
                    {...formProps}
                    className="space-y-6"
                >
                    <Card>
                        <CardHeader>
                            <div className="flex items-center gap-3">
                                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-500/10 dark:bg-blue-400/10">
                                    <UserIcon className="h-5 w-5 text-blue-500" />
                                </div>
                                <div>
                                    <CardTitle className="text-lg">
                                        {t('admin-pages.profile.personalInfo.title')}
                                    </CardTitle>
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-pages.profile.personalInfo.subtitle')}
                                    </p>
                                </div>
                            </div>
                        </CardHeader>
                        <CardContent>
                            <div className="grid gap-4 md:grid-cols-2">
                                <form.Field
                                    name="displayName"
                                    validators={{
                                        onBlur: ({ value }) => {
                                            const r =
                                                ProfileEditSchema.shape.displayName.safeParse(
                                                    value
                                                );
                                            return r.success
                                                ? undefined
                                                : r.error.issues[0]?.message;
                                        }
                                    }}
                                >
                                    {(field) => (
                                        <div>
                                            <Label htmlFor="displayName">
                                                {t('admin-pages.profile.personalInfo.displayName')}{' '}
                                                <span
                                                    aria-hidden="true"
                                                    className="text-destructive"
                                                >
                                                    *
                                                </span>
                                            </Label>
                                            <Input
                                                id="displayName"
                                                name="displayName"
                                                aria-invalid={Boolean(errors.displayName)}
                                                aria-describedby={
                                                    errors.displayName
                                                        ? 'displayName-error'
                                                        : undefined
                                                }
                                                value={field.state.value}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                onBlur={field.handleBlur}
                                                disabled={isSaving}
                                            />
                                            <FieldError
                                                id="displayName"
                                                notice={errors.displayName}
                                                errors={field.state.meta.errors}
                                            />
                                        </div>
                                    )}
                                </form.Field>

                                <form.Field
                                    name="firstName"
                                    validators={{
                                        onBlur: ({ value }) => {
                                            const r =
                                                ProfileEditSchema.shape.firstName.safeParse(value);
                                            return r.success
                                                ? undefined
                                                : r.error.issues[0]?.message;
                                        }
                                    }}
                                >
                                    {(field) => (
                                        <div>
                                            <Label htmlFor="firstName">
                                                {t('admin-pages.profile.personalInfo.firstName')}{' '}
                                                <span
                                                    aria-hidden="true"
                                                    className="text-destructive"
                                                >
                                                    *
                                                </span>
                                            </Label>
                                            <Input
                                                id="firstName"
                                                name="firstName"
                                                aria-invalid={Boolean(errors.firstName)}
                                                aria-describedby={
                                                    errors.firstName ? 'firstName-error' : undefined
                                                }
                                                value={field.state.value}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                onBlur={field.handleBlur}
                                                disabled={isSaving}
                                            />
                                            <FieldError
                                                id="firstName"
                                                notice={errors.firstName}
                                                errors={field.state.meta.errors}
                                            />
                                        </div>
                                    )}
                                </form.Field>

                                <form.Field
                                    name="lastName"
                                    validators={{
                                        onBlur: ({ value }) => {
                                            const r =
                                                ProfileEditSchema.shape.lastName.safeParse(value);
                                            return r.success
                                                ? undefined
                                                : r.error.issues[0]?.message;
                                        }
                                    }}
                                >
                                    {(field) => (
                                        <div>
                                            <Label htmlFor="lastName">
                                                {t('admin-pages.profile.personalInfo.lastName')}{' '}
                                                <span
                                                    aria-hidden="true"
                                                    className="text-destructive"
                                                >
                                                    *
                                                </span>
                                            </Label>
                                            <Input
                                                id="lastName"
                                                name="lastName"
                                                aria-invalid={Boolean(errors.lastName)}
                                                aria-describedby={
                                                    errors.lastName ? 'lastName-error' : undefined
                                                }
                                                value={field.state.value}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                onBlur={field.handleBlur}
                                                disabled={isSaving}
                                            />
                                            <FieldError
                                                id="lastName"
                                                notice={errors.lastName}
                                                errors={field.state.meta.errors}
                                            />
                                        </div>
                                    )}
                                </form.Field>

                                <form.Field
                                    name="phone"
                                    validators={{
                                        onBlur: ({ value }) => {
                                            const r =
                                                ProfileEditSchema.shape.phone.safeParse(value);
                                            return r.success
                                                ? undefined
                                                : r.error.issues[0]?.message;
                                        }
                                    }}
                                >
                                    {(field) => (
                                        <div>
                                            <Label htmlFor="phone">
                                                {t('admin-pages.profile.contactInfo.phone')}
                                            </Label>
                                            <Input
                                                id="phone"
                                                name="phone"
                                                aria-invalid={Boolean(errors.phone)}
                                                aria-describedby={
                                                    errors.phone ? 'phone-error' : undefined
                                                }
                                                type="tel"
                                                placeholder="+541134567890"
                                                value={field.state.value ?? ''}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                onBlur={field.handleBlur}
                                                disabled={isSaving}
                                            />
                                            <FieldError
                                                id="phone"
                                                notice={errors.phone}
                                                errors={field.state.meta.errors}
                                            />
                                        </div>
                                    )}
                                </form.Field>
                            </div>

                            <form.Field
                                name="avatarUrl"
                                validators={{
                                    onBlur: ({ value }) => {
                                        const r =
                                            ProfileEditSchema.shape.avatarUrl.safeParse(value);
                                        return r.success ? undefined : r.error.issues[0]?.message;
                                    }
                                }}
                            >
                                {(field) => (
                                    <div className="mt-4">
                                        <Label htmlFor="avatarUrl">
                                            {t('admin-pages.profile.personalInfo.avatarUrl')}
                                        </Label>
                                        <Input
                                            id="avatarUrl"
                                            name="avatarUrl"
                                            aria-invalid={Boolean(errors.avatarUrl)}
                                            aria-describedby={
                                                errors.avatarUrl ? 'avatarUrl-error' : undefined
                                            }
                                            type="url"
                                            placeholder="https://..."
                                            value={field.state.value ?? ''}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            onBlur={field.handleBlur}
                                            disabled={isSaving}
                                        />
                                        <FieldError
                                            id="avatarUrl"
                                            notice={errors.avatarUrl}
                                            errors={field.state.meta.errors}
                                        />
                                    </div>
                                )}
                            </form.Field>

                            <form.Field
                                name="bio"
                                validators={{
                                    onBlur: ({ value }) => {
                                        const r = ProfileEditSchema.shape.bio.safeParse(value);
                                        return r.success ? undefined : r.error.issues[0]?.message;
                                    }
                                }}
                            >
                                {(field) => (
                                    <div className="mt-4">
                                        <Label htmlFor="bio">
                                            {t('admin-pages.profile.personalInfo.bio')}
                                        </Label>
                                        <Textarea
                                            id="bio"
                                            name="bio"
                                            aria-invalid={Boolean(errors.bio)}
                                            aria-describedby={errors.bio ? 'bio-error' : undefined}
                                            rows={4}
                                            value={field.state.value ?? ''}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            onBlur={field.handleBlur}
                                            disabled={isSaving}
                                        />
                                        <FieldError
                                            id="bio"
                                            notice={errors.bio}
                                            errors={field.state.meta.errors}
                                        />
                                    </div>
                                )}
                            </form.Field>
                        </CardContent>
                    </Card>

                    {/* Read-only contact / security */}
                    <Card>
                        <CardHeader>
                            <div className="flex items-center gap-3">
                                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-500/10 dark:bg-green-400/10">
                                    <MailIcon className="h-5 w-5 text-green-500 dark:text-green-400" />
                                </div>
                                <div>
                                    <CardTitle className="text-lg">
                                        {t('admin-pages.profile.contactInfo.title')}
                                    </CardTitle>
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-pages.profile.contactInfo.subtitle')}
                                    </p>
                                </div>
                            </div>
                        </CardHeader>
                        <CardContent>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                    <span className="mb-1 block font-medium text-muted-foreground text-xs uppercase">
                                        {t('admin-pages.profile.contactInfo.email')}
                                    </span>
                                    <p className="text-sm">{email ?? '—'}</p>
                                </div>
                                <div>
                                    <span className="mb-1 block font-medium text-muted-foreground text-xs uppercase">
                                        {t('admin-pages.profile.security.roles')}
                                    </span>
                                    <p className="text-sm">
                                        {roles.length > 0 ? roles.join(', ') : '—'}
                                    </p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    <SubmitNotice {...noticeProps} />

                    {/* Submit row */}
                    <div className="flex justify-end gap-3">
                        <Button
                            type="submit"
                            disabled={isSaving}
                        >
                            {isSaving && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
                            {isSaving
                                ? t('admin-pages.profile.saving')
                                : t('admin-pages.profile.save')}
                        </Button>
                    </div>
                </form>
            </div>
        </MainPageLayout>
    );
}
