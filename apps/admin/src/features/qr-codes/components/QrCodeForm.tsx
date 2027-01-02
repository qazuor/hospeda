import type { QrCode, QrCodeCreateHttp, QrCodeUpdateHttp } from '@repo/schemas';
import { z } from 'zod';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useTranslations } from '@/hooks/use-translations';
import { hasFormChanges } from '@/lib/form-changes';
import { FieldNotice, refusalOr, SubmitNotice, useAppForm } from '@/lib/forms';
import { QrCodeRenderFields } from './QrCodeRenderFields';
import { QrCodeTagPicker } from './QrCodeTagPicker';
import {
    buildCreatePayload,
    buildUpdatePayload,
    type QrCodeFormBuildResult,
    type QrCodeFormValues,
    toFormRenderOptions
} from './qr-code-form.payload';

/**
 * Create / edit form for a redirectable QR code (HOS-981 PR 3).
 *
 * ## Three things this form is careful about
 *
 * **The slug is not editable in edit mode, and it is not merely disabled.** It
 * is absent from the submitted payload entirely, because the API refuses a body
 * that carries one — the slug is the half already printed on a sticker, and a
 * rename turns every code in the field into a dead link.
 *
 * **A render option the operator did not touch is not submitted.** The edit
 * payload carries only the drawing fields whose value actually changed against
 * the loaded row. That is what lets the API merge the patch into the stored
 * document instead of replacing it; submitting the whole object would work too,
 * but it would silently overwrite anything a concurrent edit had changed, and it
 * would make the "only what you touch is saved" promise in the UI a lie.
 *
 * **A refused submit SAYS SO.** The builders return `{ error }` rather than
 * throwing, and `useAppForm` names every field in it.
 *
 * The payload construction lives in `qr-code-form.payload.ts` and the drawing
 * fieldset in `QrCodeRenderFields.tsx` — this file was over the repo's 500-line
 * ceiling with all three in it.
 *
 * @module features/qr-codes/components/QrCodeForm
 */

export type { QrCodeFormValues } from './qr-code-form.payload';

export type QrCodeFormProps = {
    /** `create` shows the slug field and submits a full body; `edit` submits a patch. */
    readonly mode: 'create' | 'edit';
    /** The row being edited. Required in edit mode. */
    readonly initialData?: QrCode;
    /** Receives the validated payload. Rejects to signal a failed save. */
    readonly onSubmit: (payload: QrCodeCreateHttp | QrCodeUpdateHttp) => Promise<void>;
    readonly onCancel: () => void;
    readonly isSaving?: boolean;
    /**
     * HOS-2679 — the code's tag selection, controlled by the page. Tags are a
     * relation written through their own endpoint after the save, so they stay
     * OUT of the payload `onSubmit` receives. Without `onTagIdsChange` the
     * picker is not rendered.
     */
    readonly tagIds?: readonly string[];
    /** Enables navigation protection and reports changes to the route-owned tags. */
    readonly hasTagChanges?: () => boolean;
    readonly onTagIdsChange?: (next: readonly string[]) => void;
};

export function QrCodeForm({
    mode,
    initialData,
    onSubmit,
    onCancel,
    isSaving = false,
    tagIds = [],
    hasTagChanges,
    onTagIdsChange
}: QrCodeFormProps) {
    const { t } = useTranslations();
    const { form, formProps, noticeProps, errors } = useAppForm({
        schema: z.custom<QrCodeFormValues>().transform((value, ctx) => {
            const result: QrCodeFormBuildResult =
                mode === 'create'
                    ? buildCreatePayload(value)
                    : initialData
                      ? buildUpdatePayload(value, initialData)
                      : { error: { messageKey: 'invalid', fields: [] } };
            if (!('error' in result)) return result.payload;

            const { messageKey, fields } = result.error;
            const generic = messageKey === 'invalid';
            for (const field of fields) {
                ctx.issues.push({
                    code: 'custom',
                    path: field.split('.'),
                    input: value,
                    message: `admin-qr-codes.messages.${generic ? 'fieldInvalid' : messageKey}`
                });
            }
            if (generic) {
                ctx.issues.push({
                    code: 'custom',
                    input: value,
                    message: 'admin-qr-codes.messages.invalid'
                });
            }
            return z.NEVER;
        }),
        defaultValues: {
            label: initialData?.label ?? '',
            targetUrl: initialData?.targetUrl ?? '',
            description: initialData?.description ?? '',
            slug: '',
            isActive: initialData?.isActive ?? true,
            renderOptions: toFormRenderOptions(initialData)
        } satisfies QrCodeFormValues,
        resetOnSuccess: false,
        onSave: onSubmit,
        onSaveError: ({ error }) =>
            refusalOr({
                error,
                t,
                fallback: t(
                    mode === 'create'
                        ? 'admin-qr-codes.messages.createError'
                        : 'admin-qr-codes.messages.updateError'
                )
            })
    });

    return (
        <form
            {...formProps}
            className="space-y-6"
        >
            {hasTagChanges && (
                <UnsavedChangesGuard
                    isDirty={() => hasFormChanges({ form }) || hasTagChanges()}
                    isSaving={() => form.state.isSubmitting || isSaving}
                />
            )}
            <Card>
                <CardHeader>
                    <CardTitle>
                        {mode === 'create' ? t('admin-qr-codes.create') : t('admin-qr-codes.edit')}
                    </CardTitle>
                    <CardDescription>{t('admin-qr-codes.description')}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                    <form.Field name="label">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="label">{t('admin-qr-codes.form.labelLabel')}</Label>
                                <FieldNotice
                                    name="label"
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            id="label"
                                            value={field.state.value}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            onBlur={field.handleBlur}
                                            placeholder={t('admin-qr-codes.form.labelPlaceholder')}
                                        />
                                    )}
                                </FieldNotice>
                                <p className="text-muted-foreground text-sm">
                                    {t('admin-qr-codes.form.labelHelp')}
                                </p>
                            </div>
                        )}
                    </form.Field>

                    <form.Field name="targetUrl">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="targetUrl">
                                    {t('admin-qr-codes.form.targetUrlLabel')}
                                </Label>
                                <FieldNotice
                                    name="targetUrl"
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Input
                                            {...props}
                                            id="targetUrl"
                                            type="url"
                                            value={field.state.value}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            onBlur={field.handleBlur}
                                            placeholder={t(
                                                'admin-qr-codes.form.targetUrlPlaceholder'
                                            )}
                                        />
                                    )}
                                </FieldNotice>
                                <p className="text-muted-foreground text-sm">
                                    {t('admin-qr-codes.form.targetUrlHelp')}
                                </p>
                            </div>
                        )}
                    </form.Field>

                    <form.Field name="description">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="description">
                                    {t('admin-qr-codes.form.descriptionLabel')}
                                </Label>
                                <FieldNotice
                                    name="description"
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Textarea
                                            {...props}
                                            id="description"
                                            rows={3}
                                            value={field.state.value}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            onBlur={field.handleBlur}
                                            placeholder={t(
                                                'admin-qr-codes.form.descriptionPlaceholder'
                                            )}
                                        />
                                    )}
                                </FieldNotice>
                            </div>
                        )}
                    </form.Field>

                    {mode === 'create' ? (
                        <form.Field name="slug">
                            {(field) => (
                                <div className="space-y-1">
                                    <Label htmlFor="slug">
                                        {t('admin-qr-codes.form.slugLabel')}
                                    </Label>
                                    <FieldNotice
                                        name="slug"
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <Input
                                                {...props}
                                                id="slug"
                                                className="font-mono"
                                                value={field.state.value}
                                                onChange={(e) => field.handleChange(e.target.value)}
                                                onBlur={field.handleBlur}
                                                placeholder={t(
                                                    'admin-qr-codes.form.slugPlaceholder'
                                                )}
                                            />
                                        )}
                                    </FieldNotice>
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-qr-codes.form.slugHelp')}
                                    </p>
                                </div>
                            )}
                        </form.Field>
                    ) : (
                        <div className="space-y-1">
                            <Label htmlFor="slug-readonly">
                                {t('admin-qr-codes.form.slugLabel')}
                            </Label>
                            <p
                                id="slug-readonly"
                                className="font-mono text-lg"
                            >
                                {initialData?.slug}
                            </p>
                            <p className="text-muted-foreground text-sm">
                                {t('admin-qr-codes.form.slugLocked')}
                            </p>
                        </div>
                    )}

                    <form.Field name="isActive">
                        {(field) => (
                            <div className="space-y-1">
                                <div className="flex items-center space-x-2">
                                    <FieldNotice
                                        name="isActive"
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <Switch
                                                {...props}
                                                id="isActive"
                                                checked={field.state.value}
                                                onCheckedChange={(checked) =>
                                                    field.handleChange(checked)
                                                }
                                            />
                                        )}
                                    </FieldNotice>
                                    <Label htmlFor="isActive">
                                        {t('admin-qr-codes.form.isActiveLabel')}
                                    </Label>
                                </div>
                                <p className="text-muted-foreground text-sm">
                                    {t('admin-qr-codes.form.isActiveHelp')}
                                </p>
                            </div>
                        )}
                    </form.Field>

                    {onTagIdsChange ? (
                        <div className="space-y-1">
                            <Label htmlFor="qr-code-form-tags">
                                {t('admin-qr-codes.tags.formLabel')}
                            </Label>
                            <div>
                                <QrCodeTagPicker
                                    id="qr-code-form-tags"
                                    value={tagIds}
                                    onChange={onTagIdsChange}
                                />
                            </div>
                            <p className="text-muted-foreground text-sm">
                                {t('admin-qr-codes.tags.formHelp')}
                            </p>
                        </div>
                    ) : null}
                </CardContent>
            </Card>

            <QrCodeRenderFields
                Field={form.Field}
                errors={errors}
            />

            {noticeProps.errors || noticeProps.message ? (
                <div data-testid="qr-code-form-error">
                    <SubmitNotice {...noticeProps} />
                </div>
            ) : null}

            <div className="flex gap-4">
                {/*
                 * `form.Subscribe`, not `form.state.isSubmitting` read here.
                 * Reading form state during render captures the value at first
                 * render and never updates, so the button would stay in
                 * whatever state it was born in — with typecheck perfectly
                 * happy about it.
                 */}
                <form.Subscribe selector={(state) => state.isSubmitting}>
                    {(isSubmitting) => (
                        <Button
                            type="submit"
                            disabled={isSubmitting || isSaving}
                        >
                            {isSubmitting || isSaving
                                ? t('admin-entities.messages.saving')
                                : t('admin-entities.actions.save')}
                        </Button>
                    )}
                </form.Subscribe>
                <Button
                    type="button"
                    variant="outline"
                    onClick={onCancel}
                >
                    {t('admin-entities.actions.cancel')}
                </Button>
            </div>
        </form>
    );
}
