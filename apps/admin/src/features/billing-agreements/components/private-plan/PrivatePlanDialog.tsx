import {
    CreatePrivatePlanRequestSchema,
    type PrivatePlanListResponse,
    type PrivatePlanWriteResponse,
    PublishPrivatePlanVersionRequestSchema,
    type Vertical
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PlanVersionKeyRows } from '@/features/billing-plan-catalog/components/PlanVersionKeyRows';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import {
    usePrivatePlanOptions,
    usePrivatePlans,
    usePrivatePlanWrites
} from '../../hooks/usePrivatePlans';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import {
    type PrivatePlanDraft,
    privatePlanContent,
    privatePlanDraft,
    privatePlanDropsNewKeys,
    privatePlanResult
} from '../../lib/private-plan-draft';
import { PrivatePlanComplements } from './PrivatePlanComplements';

/** Create or explicitly publish a private version, retaining own values across edits. */
export function PrivatePlanDialog({
    vertical,
    plan,
    onClose,
    onSaved
}: {
    readonly vertical: Vertical;
    readonly plan?: PrivatePlanListResponse['plans'][number];
    readonly onClose: () => void;
    readonly onSaved: (result: PrivatePlanWriteResponse) => void;
}) {
    const { t } = useTranslations();
    const options = usePrivatePlanOptions({ vertical });
    const plans = usePrivatePlans({ vertical });
    const writes = usePrivatePlanWrites();
    const [draft, setDraft] = useState<PrivatePlanDraft | null>(() =>
        plan
            ? privatePlanDraft({
                  base: { ...plan, ...plan.currentVersion, visibility: 'PRIVATE' },
                  privatePlan: plan
              })
            : null
    );
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState<unknown>();
    const [confirmed, setConfirmed] = useState(false);
    const locked = useRef(false);
    // The version the draft was built from: a later reread must not move it.
    const [opened] = useState(() => plan?.currentVersion);
    const current = plans.data?.plans.find((row) => row.planId === plan?.planId)?.currentVersion;
    const changedSinceOpened = Boolean(
        draft &&
            options.data &&
            opened &&
            current &&
            privatePlanDropsNewKeys({ draft, options: options.data, opened, current })
    );
    const busy = writes.create.isPending || writes.publish.isPending;
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => dirty,
        onOpenChange: (open) => {
            if (!open && !locked.current) onClose();
        }
    });
    const form = useForm({
        defaultValues: { name: '', slug: '', description: '' },
        onSubmit: async ({ value }) => {
            if (!draft || locked.current || !options.data || !confirmed) return;
            const total = privatePlanResult({ draft, options: options.data });
            if (!total?.ok) return;
            const content = privatePlanContent({ draft });
            const parsed = plan
                ? PublishPrivatePlanVersionRequestSchema.safeParse(content)
                : CreatePrivatePlanRequestSchema.safeParse({
                      name: value.name,
                      slug: value.slug,
                      ...(value.description ? { description: value.description } : {}),
                      vertical,
                      ...content
                  });
            if (!parsed.success) {
                setError(new Error('Invalid private plan'));
                return;
            }
            locked.current = true;
            setError(undefined);
            try {
                const result = plan
                    ? await writes.publish.mutateAsync({
                          planId: plan.planId,
                          body: PublishPrivatePlanVersionRequestSchema.parse(parsed.data)
                      })
                    : await writes.create.mutateAsync(
                          CreatePrivatePlanRequestSchema.parse(parsed.data)
                      );
                onSaved(result);
            } catch (cause) {
                setError(cause);
            } finally {
                locked.current = false;
            }
        }
    });
    const change = (next: PrivatePlanDraft) => {
        setDirty(true);
        setConfirmed(false);
        setError(undefined);
        setDraft(next);
    };
    return (
        <>
            <Dialog
                open
                onOpenChange={handleOpenChange}
            >
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
                    <DialogHeader>
                        <DialogTitle>
                            {t(
                                plan
                                    ? 'admin-billing.agreements.privatePlan.publish'
                                    : 'admin-billing.agreements.privatePlan.create'
                            )}
                        </DialogTitle>
                        <DialogDescription>
                            {t('admin-billing.agreements.privatePlan.description')}
                        </DialogDescription>
                    </DialogHeader>
                    {(options.isPending || plans.isPending) && (
                        <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>
                    )}
                    {(options.error || plans.error) && (
                        <div role="alert">
                            <p>
                                {agreementErrorMessage({ error: options.error ?? plans.error, t })}
                            </p>
                            <Button
                                onClick={() => {
                                    void options.refetch();
                                    void plans.refetch();
                                }}
                            >
                                {t('admin-billing.agreements.settings.retry')}
                            </Button>
                        </div>
                    )}
                    {options.data && plans.data && (
                        <form
                            className="space-y-4"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void form.handleSubmit();
                            }}
                        >
                            <fieldset
                                disabled={busy}
                                className="space-y-4"
                            >
                                {!plan && (
                                    <>
                                        <form.Field name="description">
                                            {(field) => (
                                                <label htmlFor="private-plan-description">
                                                    {t(
                                                        'admin-billing.agreements.privatePlan.descriptionField'
                                                    )}
                                                    <Textarea
                                                        id="private-plan-description"
                                                        maxLength={2000}
                                                        value={field.state.value}
                                                        onChange={(event) => {
                                                            field.handleChange(event.target.value);
                                                            setDirty(true);
                                                            setConfirmed(false);
                                                        }}
                                                    />
                                                </label>
                                            )}
                                        </form.Field>
                                        {(['name', 'slug'] as const).map((name) => (
                                            <form.Field
                                                key={name}
                                                name={name}
                                            >
                                                {(field) => (
                                                    <label
                                                        className="block"
                                                        htmlFor={`private-plan-${name}`}
                                                    >
                                                        {t(
                                                            `admin-billing.agreements.privatePlan.${name}`
                                                        )}
                                                        <Input
                                                            id={`private-plan-${name}`}
                                                            required
                                                            value={field.state.value}
                                                            maxLength={name === 'name' ? 120 : 64}
                                                            onChange={(event) => {
                                                                field.handleChange(
                                                                    event.target.value
                                                                );
                                                                setDirty(true);
                                                                setConfirmed(false);
                                                            }}
                                                        />
                                                    </label>
                                                )}
                                            </form.Field>
                                        ))}
                                        <label className="block">
                                            {t('admin-billing.agreements.privatePlan.base')}
                                            <select
                                                value={draft?.basePlanVersionId ?? ''}
                                                onChange={(event) => {
                                                    const base = options.data.basePlans.find(
                                                        (row) =>
                                                            row.planVersionId === event.target.value
                                                    );
                                                    if (!base) return;
                                                    const next = privatePlanDraft({
                                                        base,
                                                        privatePlan: plans.data.plans.find(
                                                            (row) => row.planId === base.planId
                                                        )
                                                    });
                                                    if (next) change(next);
                                                }}
                                            >
                                                <option value="">
                                                    {t(
                                                        'admin-billing.agreements.privatePlan.choose'
                                                    )}
                                                </option>
                                                {options.data.basePlans.map((base) => (
                                                    <option
                                                        key={base.planVersionId}
                                                        value={base.planVersionId}
                                                    >
                                                        {base.name}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                    </>
                                )}
                                {draft && (
                                    <>
                                        <PlanVersionKeyRows
                                            draft={draft}
                                            setDraft={change}
                                            trialRole={false}
                                            privatePlan
                                        />
                                        <label>
                                            <input
                                                type="checkbox"
                                                checked={draft.inheritsTouristVip}
                                                onChange={(event) =>
                                                    change({
                                                        ...draft,
                                                        inheritsTouristVip: event.target.checked
                                                    })
                                                }
                                            />
                                            {t('admin-billing.agreements.privatePlan.vip')}
                                        </label>
                                        <PrivatePlanComplements
                                            draft={draft}
                                            options={options.data}
                                            onChange={change}
                                        />
                                    </>
                                )}
                                <label className="block">
                                    <input
                                        type="checkbox"
                                        checked={confirmed}
                                        onChange={(event) => {
                                            setConfirmed(event.target.checked);
                                            // A launch made meanwhile is said before saving.
                                            if (event.target.checked && plan) void plans.refetch();
                                        }}
                                    />
                                    {t('admin-billing.agreements.privatePlan.confirm')}
                                </label>
                                {changedSinceOpened && (
                                    <p role="status">
                                        {t(
                                            'admin-billing.agreements.privatePlan.changedSinceOpened'
                                        )}
                                    </p>
                                )}
                                {Boolean(error) && (
                                    <p role="alert">{agreementErrorMessage({ error, t })}</p>
                                )}
                                <Button
                                    type="submit"
                                    disabled={
                                        !draft ||
                                        !confirmed ||
                                        busy ||
                                        !privatePlanResult({ draft, options: options.data })?.ok
                                    }
                                >
                                    {t(
                                        busy
                                            ? 'admin-billing.agreements.privatePlan.saving'
                                            : 'admin-billing.agreements.privatePlan.save'
                                    )}
                                </Button>
                            </fieldset>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            {confirmDialog}
        </>
    );
}
