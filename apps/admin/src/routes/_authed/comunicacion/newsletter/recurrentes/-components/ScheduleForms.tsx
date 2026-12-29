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
import { useForm } from '@tanstack/react-form';
import {
    type FormEvent,
    type Ref,
    useEffect,
    useId,
    useImperativeHandle,
    useRef,
    useState
} from 'react';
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
import { ContentFields } from './ContentFields';
import { RecurrenceFields, recurrenceDraft, recurrencePayload } from './RecurrenceFields';
import { MissingLocaleAudience } from './SchedulePreview';
import { SoftCapWarning } from './SoftCapWarning';
import { contentDraft, inspectContent, versionPayload } from './schedule-content';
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

/** Create an initial schedule or append an immutable content version. */
export function ScheduleEditor(props: EditorProps) {
    const { t } = useTranslations();
    const nameId = useId();
    const [error, setError] = useState<string>();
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
    const form = useForm({
        defaultValues: { name: '', recurrence: recurrenceDraft({}) },
        onSubmit: async ({ value }) => {
            setError(undefined);
            const content = versionPayload({ value: draft });
            const { mismatch, invalidBlocks } = inspectContent({ value: draft });
            if (mismatch.length || invalidBlocks) {
                setError(t(`${scheduleKey}.invalid`));
                return;
            }
            try {
                if (props.mode === 'create') {
                    const parsed = CreateNewsletterScheduleSchema.safeParse({
                        name: value.name,
                        ...recurrencePayload({ value: value.recurrence }),
                        version: content
                    });
                    if (parsed.success) return await props.save(parsed.data);
                } else {
                    const parsed = createNewsletterScheduleVersionSchema({
                        frequency: props.schedule.frequency
                    }).safeParse(content);
                    if (parsed.success && base.id) {
                        const saved = await props.save({
                            ...parsed.data,
                            expectedVersionId: base.id
                        });
                        const content = contentDraft(saved);
                        setEditor({ base: { id: saved.version.id, content }, draft: content });
                        return;
                    }
                }
                setError(t(`${scheduleKey}.invalid`));
            } catch (cause) {
                setError(scheduleErrorMessage({ error: cause, t }));
            }
        }
    });
    const hasUnsavedChanges = () =>
        JSON.stringify(form.state.values) !== JSON.stringify(form.options.defaultValues) ||
        JSON.stringify(draft) !== JSON.stringify(base.content) ||
        fields.current?.hasPendingChanges() === true;
    useImperativeHandle(existing?.ref, () => ({ hasUnsavedChanges }));
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (flushing || disabled) return;
        setFlushing(true);
        try {
            // RichTextEditor emits after 200 ms. Flush its last edit before taking the form snapshot.
            await new Promise((resolve) => setTimeout(resolve, 225));
            await form.handleSubmit();
        } finally {
            setFlushing(false);
        }
    };
    return (
        <form
            className="space-y-4"
            onSubmit={submit}
            noValidate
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
                                    maxLength={120}
                                    value={field.state.value}
                                    onChange={(e) => field.handleChange(e.target.value)}
                                />
                            </label>
                        )}
                    </form.Field>
                    <form.Field name="recurrence">
                        {(field) => (
                            <RecurrenceFields
                                value={field.state.value}
                                onChange={field.handleChange}
                                disabled={flushing}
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
                disabled={disabled || flushing}
            />
            <form.Subscribe selector={(state) => state.values.recurrence.frequency}>
                {(frequency) => (
                    <SoftCapWarning
                        frequency={existing?.schedule.frequency ?? frequency}
                        policy={draft.softCapPolicy}
                    />
                )}
            </form.Subscribe>
            {error && (
                <p
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {error}
                </p>
            )}
            {!disabled && (
                <Button
                    type="submit"
                    disabled={flushing}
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
    const [invalid, setInvalid] = useState(false);
    const form = useForm({
        defaultValues: { name: schedule.name },
        onSubmit: async ({ value }) => {
            const parsed = RenameNewsletterScheduleRequestSchema.safeParse(value);
            setInvalid(!parsed.success);
            if (parsed.success) {
                try {
                    await mutation.mutateAsync(parsed.data);
                    savedName.current = value.name;
                    addToast({ variant: 'success', message: t(`${scheduleKey}.saved`) });
                } catch (error) {
                    addToast({ variant: 'error', message: scheduleErrorMessage({ error, t }) });
                }
            }
        }
    });
    useImperativeHandle(ref, () => ({
        // An untouched form can still change: it takes what a refetch brings.
        hasUnsavedChanges: () =>
            form.state.isTouched && form.state.values.name !== savedName.current
    }));
    return (
        <form
            className="space-y-2"
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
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
                            maxLength={120}
                            value={field.state.value}
                            onChange={(e) => field.handleChange(e.target.value)}
                        />
                    </label>
                )}
            </form.Field>
            {invalid && <p role="alert">{t(`${scheduleKey}.invalid`)}</p>}
            <form.Subscribe selector={(state) => state.values.name}>
                {(name) => (
                    <Button
                        type="submit"
                        variant="outline"
                        disabled={mutation.isPending || name.trim() === schedule.name}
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
    const [invalid, setInvalid] = useState(false);
    const form = useForm({
        defaultValues: { recurrence: recurrenceDraft({ schedule }) },
        onSubmit: async ({ value }) => {
            if (!canManage) return;
            const parsed = UpdateNewsletterScheduleRecurrenceRequestSchema.safeParse(
                recurrencePayload({ value: value.recurrence })
            );
            setInvalid(!parsed.success);
            if (parsed.success) {
                try {
                    await mutation.mutateAsync(parsed.data);
                    savedRecurrence.current = JSON.stringify(value.recurrence);
                    addToast({ variant: 'success', message: t(`${scheduleKey}.saved`) });
                } catch (error) {
                    addToast({ variant: 'error', message: scheduleErrorMessage({ error, t }) });
                }
            }
        }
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
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
        >
            <form.Field name="recurrence">
                {(field) => (
                    <RecurrenceFields
                        value={field.state.value}
                        onChange={field.handleChange}
                        disabled={!canManage || mutation.isPending}
                    />
                )}
            </form.Field>
            {invalid && <p role="alert">{t(`${scheduleKey}.invalid`)}</p>}
            {canManage && (
                <Button
                    type="submit"
                    variant="outline"
                    disabled={mutation.isPending}
                >
                    {t(`${scheduleKey}.saveRecurrence`)}
                </Button>
            )}
        </form>
    );
}
