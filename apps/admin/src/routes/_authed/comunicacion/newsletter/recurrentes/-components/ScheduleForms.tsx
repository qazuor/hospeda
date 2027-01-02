import {
    type CreateNewsletterSchedule,
    CreateNewsletterScheduleSchema,
    type CreateNewsletterScheduleVersionRequest,
    createNewsletterScheduleVersionSchema,
    type NewsletterSchedule,
    type NewsletterScheduleBody,
    type NewsletterScheduleSimulationResponse,
    type NewsletterScheduleVersion,
    RenameNewsletterScheduleRequestSchema,
    UpdateNewsletterScheduleRecurrenceRequestSchema
} from '@repo/schemas';
import {
    type FormEvent,
    type Ref,
    useEffect,
    useId,
    useImperativeHandle,
    useRef,
    useState
} from 'react';
import { z } from 'zod';
import type { RichTextEditorHandle } from '@/components/newsletter/RichTextEditor';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    useChangeScheduleRecurrence,
    useRenameSchedule
} from '@/hooks/newsletter/use-newsletter-schedules';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { isApiContractError } from '@/lib/errors';
import { checkPayload, SubmitNotice, useAppForm } from '@/lib/forms';
import { ContentFields } from './ContentFields';
import {
    type RecurrenceDraft,
    RecurrenceFields,
    recurrenceDraft,
    recurrencePayload
} from './RecurrenceFields';
import { MissingLocaleAudience } from './SchedulePreview';
import { SoftCapWarning } from './SoftCapWarning';
import { contentDraft, inspectContent, versionPayload } from './schedule-content';
import { scheduleFieldPath } from './schedule-field-path';
import { scheduleErrorMessage, scheduleKey } from './schedule-ui';

/** Lets the edit screen, which has several forms, ask about all of them only once. */
export interface ScheduleFormHandle {
    /** Whether leaving now would lose something typed in the form. */
    readonly hasUnsavedChanges: () => boolean;
}

type Existing = Readonly<{
    schedule: NewsletterSchedule;
    version: NewsletterScheduleVersion;
    bodies: readonly NewsletterScheduleBody[];
}>;
type EditorProps =
    | Readonly<{ mode: 'create'; save: (value: CreateNewsletterSchedule) => Promise<void> }>
    | (Existing &
          Readonly<{
              mode: 'edit';
              ref?: Ref<ScheduleFormHandle>;
              disabled: boolean;
              save: (value: CreateNewsletterScheduleVersionRequest) => Promise<Existing>;
              audience?: Pick<
                  NewsletterScheduleSimulationResponse,
                  'versionNumber' | 'excludedByMissingLocale'
              >;
          }>);

type Translate = (key: string, params?: Record<string, unknown>) => string;

/** Create an initial schedule or append an immutable content version. */
export function ScheduleEditor(props: EditorProps) {
    const { t } = useTranslations();
    const nameId = useId();
    const [flushing, setFlushing] = useState(false);
    const existing = props.mode === 'edit' ? props : undefined;
    const disabled = props.mode === 'edit' && props.disabled;
    // Keep recursive TipTap documents opaque to TanStack Form's deep field-path inference.
    const [{ base, draft }, setEditor] = useState(() => {
        const content = contentDraft(existing ?? {});
        return { base: { id: existing?.version.id, content }, draft: content };
    });
    const lastFetchedId = useRef(existing?.version.id);
    const fields = useRef<RichTextEditorHandle>(null);
    useEffect(() => {
        if (!existing || lastFetchedId.current === existing.version.id) return;
        lastFetchedId.current = existing.version.id;
        fields.current?.flush();
        setEditor((previous) => {
            if (
                previous.draft !== previous.base.content ||
                previous.base.id === existing.version.id
            ) {
                return previous;
            }
            const content = contentDraft(existing);
            return { base: { id: existing.version.id, content }, draft: content };
        });
    }, [existing]);
    const content = versionPayload({ value: draft });
    const locales = content.bodies?.map(({ locale }) => locale);
    const requestSchema = existing
        ? createNewsletterScheduleVersionSchema({ frequency: existing.schedule.frequency })
        : CreateNewsletterScheduleSchema;
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .custom<Readonly<{ name: string; recurrence: RecurrenceDraft }>>()
            .transform((value, ctx): Record<string, unknown> => {
                const { mismatch, invalidBlocks } = inspectContent({ value: draft });
                if (mismatch.length || invalidBlocks || (existing && !base.id)) {
                    ctx.issues.push({
                        code: 'custom',
                        message: t(`${scheduleKey}.invalid`),
                        input: value
                    });
                    return z.NEVER;
                }
                return existing
                    ? { ...content }
                    : {
                          name: value.name,
                          ...recurrencePayload({ value: value.recurrence }),
                          version: content
                      };
            })
            .superRefine(
                checkPayload({
                    schema: requestSchema,
                    t: t as Translate,
                    message: t(`${scheduleKey}.invalid`)
                })
            )
            .transform((body) => requestSchema.parse(body) as Record<string, unknown>),
        defaultValues: { name: '', recurrence: recurrenceDraft({}) },
        resetOnSuccess: false,
        fieldPath: (path) => scheduleFieldPath({ path, locales }),
        onSave: async (body) => {
            if (props.mode === 'create') {
                await props.save(body as CreateNewsletterSchedule);
                return;
            }
            const saved = await props.save({
                ...(body as Omit<CreateNewsletterScheduleVersionRequest, 'expectedVersionId'>),
                expectedVersionId: base.id as string
            });
            const next = contentDraft(saved);
            setEditor({ base: { id: saved.version.id, content: next }, draft: next });
        },
        onSaveError: ({ error }) =>
            isApiContractError(error) ? undefined : scheduleErrorMessage({ error, t })
    });
    const busy = flushing || isSubmitting;
    const hasUnsavedChanges = () =>
        JSON.stringify(form.state.values) !== JSON.stringify(form.options.defaultValues) ||
        JSON.stringify(draft) !== JSON.stringify(base.content) ||
        fields.current?.hasPendingChanges() === true;
    useImperativeHandle(existing?.ref, () => ({ hasUnsavedChanges }));
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy || disabled) return;
        setFlushing(true);
        try {
            // RichTextEditor emits after 200 ms. Flush its last edit before taking the form snapshot.
            await new Promise((resolve) => setTimeout(resolve, 225));
        } finally {
            // Unlock before saving, so a refused field can take the focus.
            setFlushing(false);
        }
        await formProps.onSubmit(event);
    };
    return (
        <form
            className="space-y-4"
            {...formProps}
            onSubmit={submit}
        >
            {props.mode === 'create' && (
                <UnsavedChangesGuard
                    isDirty={hasUnsavedChanges}
                    isSaving={() => form.state.isSubmitting}
                />
            )}
            {props.mode === 'create' && (
                <>
                    <form.Field name="name">
                        {(field) => (
                            <label
                                htmlFor={nameId}
                                className="grid gap-1 text-sm"
                            >
                                {t(`${scheduleKey}.name`)}
                                <Input
                                    id={nameId}
                                    name="name"
                                    aria-label={t(`${scheduleKey}.name`)}
                                    aria-invalid={Boolean(errors.name)}
                                    aria-describedby={errors.name ? `${nameId}-error` : undefined}
                                    maxLength={120}
                                    value={field.state.value}
                                    onChange={(e) => field.handleChange(e.target.value)}
                                />
                                {errors.name && (
                                    <span
                                        id={`${nameId}-error`}
                                        aria-hidden="true"
                                        className="block text-destructive text-xs"
                                    >
                                        {errors.name}
                                    </span>
                                )}
                            </label>
                        )}
                    </form.Field>
                    <form.Field name="recurrence">
                        {(field) => (
                            <RecurrenceFields
                                value={field.state.value}
                                onChange={field.handleChange}
                                disabled={busy}
                                errors={errors}
                            />
                        )}
                    </form.Field>
                </>
            )}
            {props.mode === 'edit' && props.audience && (
                <section className="space-y-2">
                    <h2 className="font-semibold">
                        {t(`${scheduleKey}.lastSavedAudience`, {
                            number: props.audience.versionNumber
                        })}
                    </h2>
                    <MissingLocaleAudience audience={props.audience.excludedByMissingLocale} />
                    {draft !== base.content && (
                        <p className="text-muted-foreground text-sm">
                            {t(`${scheduleKey}.saveToUpdateEstimate`)}
                        </p>
                    )}
                </section>
            )}
            <ContentFields
                ref={fields}
                value={draft}
                onChange={(update) =>
                    setEditor((previous) => ({
                        ...previous,
                        draft: typeof update === 'function' ? update(previous.draft) : update
                    }))
                }
                disabled={disabled || busy}
                errors={errors}
            />
            <form.Subscribe selector={(state) => state.values.recurrence.frequency}>
                {(frequency) => (
                    <SoftCapWarning
                        frequency={existing?.schedule.frequency ?? frequency}
                        policy={draft.softCapPolicy}
                    />
                )}
            </form.Subscribe>
            <SubmitNotice {...noticeProps} />
            {!disabled && (
                <Button
                    type="submit"
                    disabled={busy}
                >
                    {t(`${scheduleKey}.${props.mode === 'create' ? 'create' : 'saveVersion'}`)}
                </Button>
            )}
        </form>
    );
}

/** Rename a template independently from editing its content. */
export function ScheduleNameForm({
    ref,
    schedule
}: Readonly<{ ref?: Ref<ScheduleFormHandle>; schedule: NewsletterSchedule }>) {
    const { t } = useTranslations();
    const nameId = useId();
    const { addToast } = useToast();
    const mutation = useRenameSchedule({ scheduleId: schedule.id });
    const savedName = useRef(schedule.name);
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .custom<Readonly<{ name: string }>>()
            .superRefine(
                checkPayload({
                    schema: RenameNewsletterScheduleRequestSchema,
                    t: t as Translate,
                    message: t(`${scheduleKey}.invalid`)
                })
            )
            .transform((value) => RenameNewsletterScheduleRequestSchema.parse(value)),
        defaultValues: { name: schedule.name },
        resetOnSuccess: false,
        onSave: async (body) => {
            const sent = form.state.values.name;
            await mutation.mutateAsync(body);
            savedName.current = sent;
            addToast({ variant: 'success', message: t(`${scheduleKey}.saved`) });
        },
        onSaveError: ({ error }) =>
            isApiContractError(error) ? undefined : scheduleErrorMessage({ error, t })
    });
    useImperativeHandle(ref, () => ({
        // An untouched form can still change: it takes what a refetch brings.
        hasUnsavedChanges: () =>
            form.state.isTouched && form.state.values.name !== savedName.current
    }));
    return (
        <form
            className="space-y-2"
            {...formProps}
        >
            <form.Field name="name">
                {(field) => (
                    <label
                        htmlFor={nameId}
                        className="grid gap-1 text-sm"
                    >
                        {t(`${scheduleKey}.name`)}
                        <Input
                            id={nameId}
                            name="name"
                            aria-label={t(`${scheduleKey}.name`)}
                            aria-invalid={Boolean(errors.name)}
                            aria-describedby={errors.name ? `${nameId}-error` : undefined}
                            maxLength={120}
                            value={field.state.value}
                            onChange={(e) => field.handleChange(e.target.value)}
                        />
                        {errors.name && (
                            <span
                                id={`${nameId}-error`}
                                aria-hidden="true"
                                className="block text-destructive text-xs"
                            >
                                {errors.name}
                            </span>
                        )}
                    </label>
                )}
            </form.Field>
            <SubmitNotice {...noticeProps} />
            <form.Subscribe selector={(state) => state.values.name}>
                {(name) => (
                    <Button
                        type="submit"
                        variant="outline"
                        disabled={
                            isSubmitting || mutation.isPending || name.trim() === schedule.name
                        }
                    >
                        {t(`${scheduleKey}.rename`)}
                    </Button>
                )}
            </form.Subscribe>
        </form>
    );
}

/** Display or update recurrence, independently of write access to content. */
export function ScheduleRecurrenceForm({
    ref,
    schedule,
    canManage
}: Readonly<{
    ref?: Ref<ScheduleFormHandle>;
    schedule: NewsletterSchedule;
    canManage: boolean;
}>) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const mutation = useChangeScheduleRecurrence({ scheduleId: schedule.id });
    const savedRecurrence = useRef(JSON.stringify(recurrenceDraft({ schedule })));
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .custom<Readonly<{ recurrence: RecurrenceDraft }>>()
            .transform(
                (value): Record<string, unknown> => recurrencePayload({ value: value.recurrence })
            )
            .superRefine(
                checkPayload({
                    schema: UpdateNewsletterScheduleRecurrenceRequestSchema,
                    t: t as Translate,
                    message: t(`${scheduleKey}.invalid`)
                })
            )
            .transform((body) => UpdateNewsletterScheduleRecurrenceRequestSchema.parse(body)),
        defaultValues: { recurrence: recurrenceDraft({ schedule }) },
        resetOnSuccess: false,
        fieldPath: (path) => scheduleFieldPath({ path }),
        onSave: async (body) => {
            if (!canManage) return;
            const sent = JSON.stringify(form.state.values.recurrence);
            await mutation.mutateAsync(body);
            savedRecurrence.current = sent;
            addToast({ variant: 'success', message: t(`${scheduleKey}.saved`) });
        },
        onSaveError: ({ error }) =>
            isApiContractError(error) ? undefined : scheduleErrorMessage({ error, t })
    });
    useImperativeHandle(ref, () => ({
        // An untouched form can still change: it takes what a refetch brings.
        hasUnsavedChanges: () =>
            form.state.isTouched &&
            JSON.stringify(form.state.values.recurrence) !== savedRecurrence.current
    }));
    return (
        <form
            className="space-y-2"
            {...formProps}
        >
            <form.Field name="recurrence">
                {(field) => (
                    <RecurrenceFields
                        value={field.state.value}
                        onChange={field.handleChange}
                        disabled={!canManage || isSubmitting || mutation.isPending}
                        errors={errors}
                    />
                )}
            </form.Field>
            <SubmitNotice {...noticeProps} />
            {canManage && (
                <Button
                    type="submit"
                    variant="outline"
                    disabled={isSubmitting || mutation.isPending}
                >
                    {t(`${scheduleKey}.saveRecurrence`)}
                </Button>
            )}
        </form>
    );
}
