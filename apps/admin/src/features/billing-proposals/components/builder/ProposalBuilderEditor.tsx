import {
    type CommercialProposalDefaults,
    type CommercialProposalDetail,
    CommercialProposalDraftInputSchema,
    type CommercialProposalDraftSaved,
    type CommercialProposalOptions
} from '@repo/schemas';
import { useForm, useStore } from '@tanstack/react-form';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import {
    useCreateProposal,
    useDiscardProposalDraft,
    useLinkProposalAccount,
    useProposalOptions,
    useSaveProposalDraft
} from '../../hooks';
import { getProposalErrorKey } from '../../lib/proposal-errors';
import {
    createEmptyProposalForm,
    getProposalFormBlockers,
    type ProposalForm
} from '../../lib/proposal-form';
import {
    proposalFormFromDetail,
    toDraftInput,
    toDraftUpdateInput
} from '../../lib/proposal-form-mapping';
import { ProposalActionBar } from './ProposalActionBar';
import { ProposalDirtyGuard } from './ProposalDirtyGuard';
import { ProposalItemsSection } from './ProposalItemsSection';
import { ProposalLinesSection } from './ProposalLinesSection';
import { ProposalPriceSection } from './ProposalPriceSection';
import { ProposalRecipientSection } from './ProposalRecipientSection';
import { ProposalTermsSection } from './ProposalTermsSection';

/** Owns local draft edits independently of background query updates. */
export function ProposalBuilderEditor({
    detail,
    options: initialOptions,
    defaults,
    onReload
}: {
    readonly detail?: CommercialProposalDetail;
    readonly options: CommercialProposalOptions;
    readonly defaults: CommercialProposalDefaults;
    readonly onReload?: () => Promise<CommercialProposalDetail | undefined>;
}) {
    const { t } = useTranslations();
    const navigate = useNavigate();
    const create = useCreateProposal();
    const save = useSaveProposalDraft();
    const discard = useDiscardProposalDraft();
    const link = useLinkProposalAccount();
    const [initial, setInitial] = useState(() =>
        detail
            ? proposalFormFromDetail({ detail, options: initialOptions })
            : createEmptyProposalForm({
                  options: initialOptions,
                  defaults: {
                      validityDays: defaults.validityDays,
                      conditionsText: defaults.conditions.es
                  }
              })
    );
    const draftUpdatedAt = detail?.versions.find(
        (version) => version.status === 'DRAFT'
    )?.updatedAt;
    const expected = useRef(
        draftUpdatedAt instanceof Date ? draftUpdatedAt.toISOString() : (draftUpdatedAt ?? '')
    );
    const linked = useRef(initial.linkedUserId);
    const persistedLocale = useRef(initial.locale);
    const leaving = useRef(false);
    const savedTarget = useRef<Omit<CommercialProposalDraftSaved, 'updatedAt'> | undefined>(
        undefined
    );
    const actionSave = useRef(false);
    const saveSucceeded = useRef(false);
    const saveFailure = useRef<unknown>(undefined);
    const [error, setError] = useState<unknown>();
    const [invalid, setInvalid] = useState(false);
    const [errorPath, setErrorPath] = useState<string>();
    const [confirm, setConfirm] = useState<'discard' | 'reload' | null>(null);
    const [working, setWorking] = useState(false);
    const [issued, setIssued] = useState(false);
    const alert = useRef<HTMLParagraphElement>(null);
    const root = useRef<HTMLFormElement>(null);
    const opener = useRef<HTMLElement | null>(null);
    const form = useForm({
        defaultValues: { proposal: initial },
        onSubmit: async ({ value }) => {
            saveSucceeded.current = false;
            saveFailure.current = undefined;
            setError(undefined);
            setErrorPath(undefined);
            setInvalid(false);
            try {
                const body = toDraftInput({ form: value.proposal });
                const { linkedUserId: _linkedUserId, ...draftBody } = body;
                const parsed = CommercialProposalDraftInputSchema.safeParse(draftBody);
                if (!parsed.success) {
                    setInvalid(true);
                    setErrorPath(parsed.error.issues[0]?.path.join('.'));
                    return;
                }
                const targetId = detail?.id ?? savedTarget.current?.id;
                if (targetId) {
                    const saved = await save.mutateAsync({
                        id: targetId,
                        body: toDraftUpdateInput({
                            form: value.proposal,
                            expectedUpdatedAt: expected.current
                        })
                    });
                    savedTarget.current = saved;
                    persistedLocale.current = value.proposal.locale;
                    expected.current =
                        saved.updatedAt instanceof Date
                            ? saved.updatedAt.toISOString()
                            : saved.updatedAt;
                    if (linked.current !== value.proposal.linkedUserId) {
                        await link.mutateAsync({
                            id: targetId,
                            body: { userId: value.proposal.linkedUserId }
                        });
                        linked.current = value.proposal.linkedUserId;
                    }
                    setInitial(value.proposal);
                    form.reset(value);
                    saveSucceeded.current = true;
                } else {
                    const saved = await create.mutateAsync({ body });
                    savedTarget.current = saved;
                    expected.current =
                        saved.updatedAt instanceof Date
                            ? saved.updatedAt.toISOString()
                            : saved.updatedAt;
                    linked.current = value.proposal.linkedUserId;
                    setInitial(value.proposal);
                    form.reset(value);
                    saveSucceeded.current = true;
                    if (!actionSave.current) {
                        leaving.current = true;
                        await navigate({
                            to: '/billing/proposals/$id/edit',
                            params: { id: saved.id }
                        });
                    }
                }
            } catch (failure) {
                saveFailure.current = failure;
                setError(failure);
                if (isApiError(failure)) {
                    const body = failure.body as { error?: { details?: { path?: unknown } } };
                    const path = body?.error?.details?.path;
                    setErrorPath(
                        typeof path === 'string'
                            ? path
                            : Array.isArray(path)
                              ? path.join('.')
                              : undefined
                    );
                }
            }
        }
    });
    // TYPE-WORKAROUND: store versions differ between Form and Store in this workspace.
    const store = form.store as unknown as Parameters<typeof useStore>[0];
    const state = useStore(store, (value) => value as typeof form.state);
    const values = state.values.proposal;
    const remoteDraft = detail?.versions.find((version) => version.status === 'DRAFT');
    const draftUnavailable = Boolean(detail && !remoteDraft);
    const remoteChanged = Boolean(
        detail &&
            !state.isSubmitting &&
            !issued &&
            (draftUnavailable || remoteDraft?.locale !== persistedLocale.current)
    );
    const catalog = useProposalOptions({ locale: values.locale });
    const options = catalog.data ?? initialOptions;
    const busy = state.isSubmitting || working || issued;
    const hasIssued = detail?.versions.some((version) => version.status === 'ISSUED');
    const existingProposal = Boolean(detail || savedTarget.current);
    const discardDescription = existingProposal
        ? hasIssued
            ? 'admin-commercial-proposals.editor.discardDraft'
            : 'admin-commercial-proposals.editor.discardProposal'
        : 'admin-commercial-proposals.editor.discardNew';
    const discardLabel = existingProposal
        ? hasIssued
            ? 'admin-commercial-proposals.editor.deleteDraft'
            : 'admin-commercial-proposals.editor.deleteProposal'
        : 'admin-commercial-proposals.editor.discard';
    const fieldErrors = errorPath
        ? {
              [errorPath]: invalid
                  ? t('admin-commercial-proposals.editor.invalid')
                  : t(getProposalErrorKey({ error }))
          }
        : undefined;
    const conflict =
        Boolean(error) &&
        getProposalErrorKey({ error }) === 'admin-commercial-proposals.errors.proposalDraftChanged';
    useEffect(() => {
        if ((!error && !invalid) || busy) return;
        const fieldId =
            errorPath === 'validityDays'
                ? 'proposal-validity'
                : errorPath === 'amount' || errorPath === 'amountMinor'
                  ? 'proposal-amount'
                  : errorPath;
        const field = fieldId
            ? root.current?.querySelector<HTMLElement>(
                  `[id="${CSS.escape(fieldId)}"], [data-error-path="${CSS.escape(fieldId)}"]`
              )
            : null;
        const target = field?.matches('input,button,textarea,[tabindex]')
            ? field
            : field?.querySelector<HTMLElement>('input,button,textarea,[tabindex]');
        (target ?? alert.current)?.focus();
    }, [error, invalid, busy, errorPath]);
    const change = (next: ProposalForm) => {
        const localeChanged = next.locale !== values.locale;
        form.setFieldValue(
            'proposal',
            localeChanged
                ? {
                      ...next,
                      conditions: 'current',
                      conditionsText: defaults.conditions[next.locale] || defaults.conditions.es
                  }
                : next
        );
    };
    const open = (action: 'discard' | 'reload') => {
        opener.current = document.activeElement as HTMLElement;
        setConfirm(action);
    };
    const confirmed = async () => {
        setWorking(true);
        try {
            if (confirm === 'reload') {
                const fresh = await onReload?.();
                if (!fresh || fresh.erasedAt) throw new Error('Proposal unavailable');
                const draft = fresh.versions.find((version) => version.status === 'DRAFT');
                if (!draft) throw new Error('Draft unavailable');
                const next = proposalFormFromDetail({ detail: fresh, options, version: draft });
                setInitial(next);
                form.reset({ proposal: next });
                expected.current =
                    draft.updatedAt instanceof Date
                        ? draft.updatedAt.toISOString()
                        : draft.updatedAt;
                savedTarget.current = {
                    id: fresh.id,
                    number: fresh.number,
                    versionNumber: draft.versionNumber
                };
                linked.current = fresh.linkedUserId;
                persistedLocale.current = next.locale;
                setError(undefined);
                setInvalid(false);
                setErrorPath(undefined);
            } else {
                const id = detail?.id ?? savedTarget.current?.id;
                if (id) await discard.mutateAsync({ id });
                leaving.current = true;
                await navigate({ to: '/billing/proposals' });
            }
            setConfirm(null);
        } catch (failure) {
            setError(failure);
            setConfirm(null);
        } finally {
            setWorking(false);
        }
    };
    return (
        <form
            ref={root}
            className="space-y-6"
            noValidate
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
        >
            <ProposalDirtyGuard
                isDirty={() =>
                    !leaving.current &&
                    JSON.stringify(form.state.values.proposal) !==
                        JSON.stringify(form.options.defaultValues?.proposal)
                }
                isSaving={() => form.state.isSubmitting || working || leaving.current}
            />
            {remoteChanged && (
                <p role="alert">{t('admin-commercial-proposals.editor.remoteChanged')}</p>
            )}
            {(Boolean(error) || invalid) && (
                <div>
                    <p
                        ref={alert}
                        tabIndex={-1}
                        role="alert"
                    >
                        {invalid
                            ? t('admin-commercial-proposals.editor.invalid')
                            : t(getProposalErrorKey({ error }))}
                    </p>
                    {conflict && (
                        <Button
                            type="button"
                            onClick={() => open('reload')}
                        >
                            {t('admin-commercial-proposals.editor.reload')}
                        </Button>
                    )}
                </div>
            )}
            <fieldset
                disabled={busy}
                className="space-y-6"
            >
                <ProposalRecipientSection
                    form={values}
                    onChange={change}
                    errors={fieldErrors}
                />
                <ProposalLinesSection
                    storedLines={remoteDraft?.content.lines}
                    warnings={detail?.warnings}
                    form={values}
                    onChange={change}
                    options={options}
                    errorPath={errorPath}
                />
                <ProposalItemsSection
                    errors={fieldErrors}
                    form={values}
                    onChange={change}
                />
                <ProposalPriceSection
                    errors={fieldErrors}
                    form={values}
                    onChange={change}
                    options={options}
                />
                <ProposalTermsSection
                    errors={fieldErrors}
                    form={values}
                    onChange={change}
                    currentConditionsText={
                        defaults.conditions[values.locale] || defaults.conditions.es
                    }
                />
            </fieldset>
            <ProposalActionBar
                onPrepare={async () => {
                    const dirty =
                        JSON.stringify(form.state.values.proposal) !==
                        JSON.stringify(form.options.defaultValues?.proposal);
                    if (!dirty && savedTarget.current)
                        return { ...savedTarget.current, updatedAt: new Date(expected.current) };
                    if (!dirty && detail && remoteDraft)
                        return {
                            id: detail.id,
                            number: detail.number,
                            versionNumber: remoteDraft.versionNumber,
                            updatedAt: new Date(expected.current)
                        };
                    actionSave.current = true;
                    try {
                        await form.handleSubmit();
                        if (saveFailure.current) throw saveFailure.current;
                        return saveSucceeded.current && savedTarget.current
                            ? { ...savedTarget.current, updatedAt: new Date(expected.current) }
                            : undefined;
                    } finally {
                        actionSave.current = false;
                    }
                }}
                onIssued={async (id, sending) => {
                    leaving.current = true;
                    setIssued(true);
                    if (sending) return;
                    await navigate({ to: '/billing/proposals/$id', params: { id } });
                }}
                onBusyChange={setWorking}
                onConflict={async (failure) => {
                    setError(failure);
                    await onReload?.();
                }}
                onConflictFocus={() => alert.current?.focus()}
                busy={busy}
                blocked={
                    draftUnavailable
                        ? 'draftUnavailable'
                        : catalog.isPending
                          ? 'optionsLoading'
                          : catalog.isError
                            ? 'optionsError'
                            : getProposalFormBlockers({ form: values }).length > 0
                              ? 'incomplete'
                              : null
                }
                onRetryOptions={() => void catalog.refetch()}
                onDiscard={() => open('discard')}
            />
            <AlertDialog
                open={confirm !== null}
                onOpenChange={(open) => {
                    if (!open && !working) setConfirm(null);
                }}
            >
                <AlertDialogContent
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        opener.current?.focus();
                    }}
                    onEscapeKeyDown={(event) => {
                        if (working) event.preventDefault();
                    }}
                >
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t(
                                confirm === 'reload'
                                    ? 'admin-commercial-proposals.editor.reload'
                                    : 'admin-commercial-proposals.editor.discard'
                            )}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t(
                                confirm === 'reload'
                                    ? 'admin-commercial-proposals.editor.confirmLoss'
                                    : discardDescription
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={working}>
                            {t('admin-commercial-proposals.common.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                            disabled={working}
                            onClick={(event) => {
                                event.preventDefault();
                                void confirmed();
                            }}
                        >
                            {t(
                                confirm === 'reload'
                                    ? 'admin-commercial-proposals.common.confirm'
                                    : discardLabel
                            )}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </form>
    );
}
