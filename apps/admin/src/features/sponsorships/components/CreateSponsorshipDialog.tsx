/**
 * Create Sponsorship Dialog
 *
 * SPEC-117 D-SPONSORSHIP.1 — wires the previously no-op "Crear patrocinio" button.
 * Minimum viable form: sponsor user, level, target (type + id), schedule window,
 * optional slug + linkUrl. Status defaults server-side to PENDING.
 */

import type { ApiErrorShape } from '@repo/i18n';
import { PermissionEnum, SponsorshipLevelSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { NamedEntitySelectField } from '@/components/entity-form/fields/entity-selects/NamedEntitySelectField';
import { FormErrorSummary } from '@/components/entity-pages/FormErrorSummary';
import { OwnerSelect } from '@/components/selects/OwnerSelect';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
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
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { fetchApi } from '@/lib/api/client';
import { translateAdminApiError } from '@/lib/errors';
import { adminLogger } from '@/utils/logger';
import { useCreateSponsorshipMutation } from '../hooks/useSponsorshipQueries';

interface CreateSponsorshipDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
}

interface FormState {
    sponsorUserId: string;
    levelId: string;
    targetType: 'event' | 'post';
    targetId: string;
    startsAt: string;
    endsAt: string;
    slug: string;
    linkUrl: string;
}

const INITIAL_STATE: FormState = {
    sponsorUserId: '',
    levelId: '',
    targetType: 'post',
    targetId: '',
    startsAt: '',
    endsAt: '',
    slug: '',
    linkUrl: ''
};

const LevelsPageSchema = z.object({
    items: z.array(SponsorshipLevelSchema.pick({ id: true, name: true, targetType: true })),
    pagination: z.object({
        total: z.number().int().nonnegative(),
        pageSize: z.number().int().positive()
    })
});

/** Creates a post or event sponsorship using the operator's effective permissions. */
export function CreateSponsorshipDialog({ open, onOpenChange }: CreateSponsorshipDialogProps) {
    const { addToast } = useToast();
    const { t } = useTranslations();
    const mutation = useCreateSponsorshipMutation();
    const [values, setValues] = useState<FormState>(INITIAL_STATE);
    const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
    const [submitError, setSubmitError] = useState<string>();
    const { isLoading } = useAuthContext();
    const permissions = useUserPermissions();
    const canReadUsers = !isLoading && permissions.includes(PermissionEnum.USER_READ_ALL);

    // Discard the selected ID in the same render that observes permission loss.
    if (!canReadUsers && values.sponsorUserId) setValues({ ...values, sponsorUserId: '' });

    // Levels are filtered client-side by targetType so the admin cannot pair an
    // EVENT level with a POST sponsorship (server-side guard exists too).
    const levelsQuery = useQuery({
        queryKey: ['sponsorship-dialog-levels'],
        queryFn: async () => {
            const r = await fetchApi({
                path: '/api/v1/admin/sponsorship-levels?pageSize=100',
                schema: LevelsPageSchema
            });
            return r.data;
        },
        enabled: open,
        staleTime: 60_000
    });

    const filteredLevels = (levelsQuery.data?.items ?? []).filter(
        (l) => l.targetType === values.targetType
    );
    const pagination = levelsQuery.data?.pagination;
    const isDirty = () =>
        (Object.keys(INITIAL_STATE) as (keyof FormState)[]).some(
            (field) => values[field] !== INITIAL_STATE[field]
        );

    const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
        setSubmitError(undefined);
        setValues((prev) => ({ ...prev, [key]: value }));
        if (errors[key]) {
            setErrors((prev) => {
                const next = { ...prev };
                delete next[key];
                return next;
            });
        }
    };

    const reset = () => {
        setValues(INITIAL_STATE);
        setErrors({});
        setSubmitError(undefined);
    };

    const handleSubmit = async () => {
        if (!canReadUsers || mutation.isPending) return;
        setSubmitError(undefined);
        const nextErrors: Partial<Record<keyof FormState, string>> = {};
        if (!values.sponsorUserId) nextErrors.sponsorUserId = 'El patrocinador es obligatorio';
        if (!values.levelId) nextErrors.levelId = 'El nivel es obligatorio';
        if (!values.targetId.trim()) nextErrors.targetId = 'El ID del contenido es obligatorio';
        if (!values.startsAt) nextErrors.startsAt = 'La fecha de inicio es obligatoria';
        if (Object.keys(nextErrors).length > 0) {
            setErrors(nextErrors);
            return;
        }

        const payload: Record<string, unknown> = {
            sponsorUserId: values.sponsorUserId,
            levelId: values.levelId,
            targetType: values.targetType,
            targetId: values.targetId.trim(),
            startsAt: new Date(values.startsAt).toISOString()
        };
        if (values.endsAt) payload.endsAt = new Date(values.endsAt).toISOString();
        if (values.slug.trim()) payload.slug = values.slug.trim();
        if (values.linkUrl.trim()) payload.linkUrl = values.linkUrl.trim();

        try {
            await mutation.mutateAsync(payload);
            addToast({
                title: 'Patrocinio creado',
                message: 'El patrocinio se creó exitosamente',
                variant: 'success'
            });
            reset();
            onOpenChange(false);
        } catch (error) {
            adminLogger.error('[CreateSponsorshipDialog] Submit failed', error);
            setSubmitError(
                translateAdminApiError({
                    error: error as ApiErrorShape,
                    t,
                    fallback: 'No pudimos crear el patrocinio. Probá de nuevo.'
                })
            );
        }
    };

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty,
        onOpenChange: (next) => {
            if (!next) reset();
            onOpenChange(next);
        }
    });

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-w-2xl">
                <DialogHeader>
                    <DialogTitle>Crear patrocinio</DialogTitle>
                    <DialogDescription>
                        Asigná un patrocinador y nivel a un post o evento existente.
                    </DialogDescription>
                </DialogHeader>

                {open && (
                    <UnsavedChangesGuard
                        isDirty={isDirty}
                        isSaving={() => mutation.isPending}
                    />
                )}
                <FormErrorSummary errors={{ ...errors, _form: submitError }} />
                <div className="grid gap-4 py-2 [&>*]:min-w-0">
                    <div className="grid gap-2">
                        {open && (
                            <PermissionGate
                                permissions={[PermissionEnum.USER_READ_ALL]}
                                fallback={
                                    <p role="status">
                                        {t('admin-pages.createSponsorship.userReadDenied')}
                                    </p>
                                }
                            >
                                <OwnerSelect
                                    value={values.sponsorUserId}
                                    onValueChange={(value) => setField('sponsorUserId', value)}
                                    disabled={mutation.isPending}
                                    error={errors.sponsorUserId}
                                    searchField={{
                                        id: 'cs-sponsor',
                                        type: FieldTypeEnum.USER_SELECT,
                                        label: 'Patrocinador',
                                        required: true,
                                        modes: ['create']
                                    }}
                                />
                            </PermissionGate>
                        )}
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="cs-level">Nivel*</Label>
                        <Select
                            value={values.levelId}
                            onValueChange={(v) => setField('levelId', v)}
                        >
                            <SelectTrigger id="cs-level">
                                <SelectValue
                                    placeholder={
                                        levelsQuery.isLoading
                                            ? 'Cargando niveles...'
                                            : filteredLevels.length === 0
                                              ? `Sin niveles para ${values.targetType === 'event' ? 'eventos' : 'posts'}`
                                              : 'Seleccioná un nivel'
                                    }
                                />
                            </SelectTrigger>
                            <SelectContent>
                                {filteredLevels.map((l) => (
                                    <SelectItem
                                        key={l.id}
                                        value={l.id}
                                    >
                                        {l.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {pagination && pagination.total > pagination.pageSize && (
                            <p role="status">
                                {t('admin-pages.createSponsorship.levelsTruncated')}
                            </p>
                        )}
                        {levelsQuery.isError && (
                            <p role="alert">
                                {t('admin-pages.createSponsorship.levelsUnavailable')}
                            </p>
                        )}
                        {errors.levelId && (
                            <p className="text-destructive text-sm">{errors.levelId}</p>
                        )}
                    </div>

                    <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
                        <div className="grid gap-2">
                            <Label htmlFor="cs-target-type">Tipo de contenido*</Label>
                            <Select
                                value={values.targetType}
                                onValueChange={(v) => {
                                    const next = v as 'event' | 'post';
                                    // Reset levelId if it no longer matches the new targetType.
                                    setValues((prev) => ({
                                        ...prev,
                                        targetType: next,
                                        targetId: '',
                                        levelId: ''
                                    }));
                                    setErrors((prev) => {
                                        const cleared = { ...prev };
                                        cleared.targetType = undefined as never;
                                        cleared.levelId = undefined as never;
                                        cleared.targetId = undefined;
                                        return cleared;
                                    });
                                }}
                            >
                                <SelectTrigger id="cs-target-type">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="post">Post</SelectItem>
                                    <SelectItem value="event">Evento</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="grid gap-2">
                            <NamedEntitySelectField
                                key={values.targetType}
                                kind={values.targetType}
                                config={{
                                    id: 'cs-target-id',
                                    type: FieldTypeEnum.ENTITY_SELECT,
                                    label: t(
                                        `admin-billing.sponsorships.targetTypes.${values.targetType}`
                                    )
                                }}
                                value={values.targetId}
                                onChange={(id) => setField('targetId', id ?? '')}
                                error={errors.targetId}
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
                        <div className="grid gap-2">
                            <Label htmlFor="cs-starts">Inicio*</Label>
                            <Input
                                id="cs-starts"
                                type="date"
                                value={values.startsAt}
                                onChange={(e) => setField('startsAt', e.target.value)}
                            />
                            {errors.startsAt && (
                                <p className="text-destructive text-sm">{errors.startsAt}</p>
                            )}
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="cs-ends">Fin (opcional)</Label>
                            <Input
                                id="cs-ends"
                                type="date"
                                value={values.endsAt}
                                onChange={(e) => setField('endsAt', e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
                        <div className="grid gap-2">
                            <Label htmlFor="cs-slug">Slug (opcional)</Label>
                            <Input
                                id="cs-slug"
                                value={values.slug}
                                onChange={(e) => setField('slug', e.target.value)}
                                placeholder="Auto si vacío"
                            />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="cs-link">URL de destino (opcional)</Label>
                            <Input
                                id="cs-link"
                                type="url"
                                value={values.linkUrl}
                                onChange={(e) => setField('linkUrl', e.target.value)}
                                placeholder="https://..."
                            />
                        </div>
                    </div>
                </div>

                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => handleOpenChange(false)}
                        disabled={mutation.isPending}
                    >
                        Cancelar
                    </Button>
                    <Button
                        onClick={handleSubmit}
                        disabled={!canReadUsers || mutation.isPending}
                    >
                        {mutation.isPending ? 'Creando...' : 'Crear patrocinio'}
                    </Button>
                </DialogFooter>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
