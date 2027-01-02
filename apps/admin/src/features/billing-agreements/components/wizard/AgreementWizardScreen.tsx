import {
    type AdminAgreementEligibilityResponse,
    type AdminAgreementPreviewResponse,
    PermissionEnum
} from '@repo/schemas';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { searchUsers } from '@/components/entity-form/fields/entity-selects/utils/user-api.utils';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useAgreementCustomerLookup } from '../../hooks/useAgreementCustomerLookup';
import { useAgreementOffer } from '../../hooks/useAgreementOffer';
import type { AgreementOfferReplacement } from '../../hooks/useAgreementOfferReplacement';
import { agreementEligibilityQuery } from '../../hooks/useAgreements';
import { customerIdentity, useProposalLink } from '../../hooks/useProposalLink';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { existingCustomerId, replacementEligibility } from '../../lib/agreement-offer-state';
import {
    type AgreementWizardDraft,
    agreementDraftToRequest,
    createAgreementWizardDraft,
    currentAgreementEffect,
    versionTerms
} from '../../lib/agreement-wizard-draft';
import { parseAgreementPrefill } from '../../lib/agreement-wizard-prefill';
import { ChargingPanel } from './ChargingPanel';
import { CustomerStep } from './CustomerStep';
import { ItemsStep } from './ItemsStep';
import { LinesStep, type RenderLineExtra } from './LinesStep';
import { OfferRecoveryNotice } from './OfferRecoveryNotice';
import { OfferGoneNotice, ReplaceOfferHeader, ReplaceOutcomeNotice } from './ReplaceOfferNotices';
import { ReviewStep } from './ReviewStep';

const STEPS = ['customerStep', 'linesStep', 'itemsStep', 'chargingStep', 'reviewStep'] as const;

/** Entry data of a prefilled wizard; it is untrusted and parsed field by field. */
interface AgreementWizardEntry {
    readonly initialDraft?: unknown;
    /** Label of a prefilled existing account; display only, never sent. */
    readonly initialCustomerName?: string;
    /** Set to replace a pending offer: the customer and the trade name stay as they are. */
    readonly replacement?: AgreementOfferReplacement;
    /** Proposes a plan under each line, with the trade name as typed so far. */
    readonly renderLineExtra?: (
        input: Parameters<RenderLineExtra>[0] & { readonly tradeName: string }
    ) => ReturnType<RenderLineExtra>;
}

/** Permission boundary keeps all customer reads inside the authorized subtree. */
export function AgreementWizardScreen(entry: AgreementWizardEntry) {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
            <ReadyWizard {...entry} />
        </PermissionGate>
    );
}

/** Opens a prefilled existing account only over eligibility read now, never over the cache. */
function ReadyWizard({
    initialDraft,
    initialCustomerName,
    replacement,
    renderLineExtra
}: AgreementWizardEntry) {
    const [draft] = useState(() => parseAgreementPrefill({ initialDraft }));
    const userId = draft.customer?.kind === 'EXISTING' ? draft.customer.userId : '';
    const query = useQuery({
        ...agreementEligibilityQuery({ userId }),
        enabled: Boolean(userId),
        staleTime: 0,
        refetchOnMount: 'always'
    });
    const { t } = useTranslations();
    const [eligibility, setEligibility] = useState<AdminAgreementEligibilityResponse>();
    // Latched: a later reread that fails must never unmount what staff already edited.
    if (!eligibility && query.isFetchedAfterMount && !query.isError && query.data)
        setEligibility(query.data);
    if (userId && !eligibility)
        return query.isError && !query.isFetching ? (
            <div role="alert">
                <p>{agreementErrorMessage({ error: query.error, t })}</p>
                <Button onClick={() => void query.refetch()}>
                    {t('admin-billing.agreements.settings.retry')}
                </Button>
            </div>
        ) : (
            <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>
        );
    return (
        <Wizard
            replacement={replacement}
            renderLineExtra={renderLineExtra}
            initialDraft={initialDraft}
            initialCustomerName={initialCustomerName}
            initialEligibility={eligibility}
        />
    );
}

function Wizard({
    initialDraft,
    initialCustomerName = '',
    initialEligibility,
    replacement,
    renderLineExtra
}: AgreementWizardEntry & {
    readonly initialEligibility?: AdminAgreementEligibilityResponse;
}) {
    const { t } = useTranslations();
    const { user } = useAuthContext();
    const [draft, setDraft] = useState(() => parseAgreementPrefill({ initialDraft }));
    const [dirty, setDirty] = useState(false);
    // A replacement starts at the verticals: its customer is not open to change.
    const firstStep = replacement ? 1 : 0;
    const [step, setStep] = useState(firstStep);
    const [customerRevision, setCustomerRevision] = useState(0);
    const [customerChanged, setCustomerChanged] = useState(false);
    // Discarded terms are no longer a prefill: the next customer gets the Partner suggestion.
    const [termsDiscarded, setTermsDiscarded] = useState(false);
    const [preview, setPreview] = useState<AdminAgreementPreviewResponse | null>(null);
    const [error, setError] = useState<unknown>();
    const [conflict, setConflict] = useState<string | null>(null);
    const [uncertain, setUncertain] = useState(false);
    const [notFound, setNotFound] = useState(false);
    const [found, setFound] = useState<string | null>(null);
    const [customerName, setCustomerName] = useState(initialCustomerName);
    const proposal = useProposalLink({ initial: draft });
    const [switchingCustomer, setSwitchingCustomer] = useState(false);
    const completed = useRef(false);
    const locked = useRef(false);
    const navigate = useNavigate();
    const acts = useAgreementOffer();
    const previewPending = acts.preview.isPending || Boolean(replacement?.previewPending);
    const busy =
        switchingCustomer ||
        Boolean(replacement?.busy) ||
        previewPending ||
        acts.offer.isPending ||
        acts.recover.isPending;
    const request = agreementDraftToRequest({ draft });
    const [eligibility, setEligibility] = useState<AdminAgreementEligibilityResponse | null>(
        initialEligibility ?? null
    );
    const lookup = useAgreementCustomerLookup();
    const client = useQueryClient();
    const heading = useRef<HTMLHeadingElement>(null);
    const shownStep = useRef(step);
    useEffect(() => {
        if (shownStep.current === step) return;
        shownStep.current = step;
        heading.current?.focus();
    }, [step]);
    const change = (
        patch:
            | Partial<AgreementWizardDraft>
            | ((previous: AgreementWizardDraft) => Partial<AgreementWizardDraft>)
    ) => {
        setDirty(true);
        setPreview(null);
        setConflict(null);
        setDraft((previous) => ({
            ...previous,
            ...(typeof patch === 'function' ? patch(previous) : patch)
        }));
    };
    const finish = (agreementId: string) => {
        completed.current = true;
        setDirty(false);
        void navigate({ to: ADMIN_ROUTES.agreements.detail, params: { agreementId } });
    };
    const offer = async () => {
        const request = agreementDraftToRequest({ draft });
        if (!request || !preview?.valid || preview.blocking.length || locked.current || uncertain)
            return;
        locked.current = true;
        setError(undefined);
        setConflict(null);
        setNotFound(false);
        try {
            if (!replacement) finish((await acts.offer.mutateAsync(request)).agreementId);
            else if ((await replacement.submit(versionTerms(request))) === 'published')
                finish(replacement.agreementId);
        } catch (cause) {
            setError(cause);
            // A replacement settles its own unknown outcomes: here it is always a refusal.
            if (replacement) return setPreview(null);
            const existingId = isApiError(cause) ? existingCustomerId(cause.body) : null;
            if (existingId) setConflict(existingId);
            else if (!isApiError(cause) || cause.status >= 500) setUncertain(true);
            // The reviewed answer is stale once the server refuses: ask for it again.
            else setPreview(null);
        } finally {
            locked.current = false;
        }
    };
    const review = async (next: AgreementWizardDraft) => {
        const request = agreementDraftToRequest({ draft: next });
        if (!request || locked.current) return;
        locked.current = true;
        setError(undefined);
        setPreview(null);
        setStep(4);
        try {
            const result = replacement
                ? await replacement.preview(versionTerms(request))
                : await acts.preview.mutateAsync(request);
            setPreview(result);
            const existing = result.problems.find(
                (problem) => problem.code === 'AGREEMENT_CUSTOMER_EXISTS'
            );
            const id = z.string().uuid().safeParse(existing?.params?.userId);
            if (id.success) setConflict(id.data);
        } catch (cause) {
            setError(cause);
        } finally {
            locked.current = false;
        }
    };
    return (
        <div className="space-y-6">
            {replacement && (
                <ReplaceOfferHeader
                    agreementId={replacement.agreementId}
                    customerName={customerName}
                    tradeName={draft.tradeName}
                />
            )}
            {/* Said on top of what staff loaded, which stays readable and can no longer be sent. */}
            {replacement?.gone && (
                <OfferGoneNotice
                    agreementId={replacement.agreementId}
                    reason={replacement.gone}
                />
            )}
            <UnsavedChangesGuard
                isDirty={() => dirty && !completed.current}
                isSaving={() => locked.current}
            />
            <ol className="flex flex-wrap gap-4">
                {STEPS.slice(firstStep).map((name, index) => (
                    <li
                        key={name}
                        aria-current={index + firstStep === step ? 'step' : undefined}
                    >
                        {t(`admin-billing.agreements.wizard.${name}`)}
                    </li>
                ))}
            </ol>
            <h2
                ref={heading}
                tabIndex={-1}
                className="font-semibold text-lg"
            >
                {t(`admin-billing.agreements.wizard.${STEPS[step] ?? STEPS[0]}`)}
            </h2>
            {customerChanged && (
                <p role="status">{t('admin-billing.agreements.wizard.customerChanged')}</p>
            )}
            {proposal.detached && (
                <p role="alert">{t('admin-billing.agreements.wizard.proposalDetached')}</p>
            )}
            {Boolean(error) && <p role="alert">{agreementErrorMessage({ error, t })}</p>}
            {replacement && (
                <ReplaceOutcomeNotice
                    notice={replacement.notice}
                    busy={busy}
                    onRecheck={() => void replacement.recheck()}
                />
            )}
            {step > firstStep && !uncertain && (
                <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                        setError(undefined);
                        setNotFound(false);
                        setStep(step - 1);
                    }}
                >
                    {t('admin-billing.agreements.wizard.back')}
                </Button>
            )}
            {!replacement && (
                <div hidden={step !== 0}>
                    <CustomerStep
                        key={customerRevision}
                        draft={draft}
                        initialEligibility={eligibility ?? undefined}
                        initialName={customerName}
                        actorId={user?.id ?? ''}
                        lookup={(input) => lookup.mutateAsync(input)}
                        searchUsers={searchUsers}
                        readEligibility={(userId) =>
                            client.fetchQuery({
                                ...agreementEligibilityQuery({ userId }),
                                staleTime: 0
                            })
                        }
                        onChange={(patch, current, name) => {
                            const { link, restore } = proposal.follow({
                                draft,
                                patch,
                                customerName
                            });
                            if (current !== undefined) setEligibility(current);
                            if (restore) {
                                change(restore.apply);
                                setCustomerName(name ?? restore.customerName);
                                setCustomerChanged(false);
                                setTermsDiscarded(false);
                                // The step reads the restored trade name and notes again.
                                setCustomerRevision((value) => value + 1);
                                return;
                            }
                            if (
                                patch.customer !== undefined &&
                                customerIdentity(draft.customer) !== null &&
                                customerIdentity(patch.customer) !==
                                    customerIdentity(draft.customer)
                            ) {
                                if (draft.lines.length || draft.items.length || draft.paymentMethod)
                                    setCustomerChanged(true);
                                setTermsDiscarded(true);
                                change({
                                    ...createAgreementWizardDraft(),
                                    tradeName: draft.tradeName,
                                    internalNotes: draft.internalNotes,
                                    ...patch,
                                    ...link
                                });
                            } else change({ ...patch, ...link });
                            if (name !== undefined) setCustomerName(name);
                        }}
                        onDirty={() => setDirty(true)}
                        onNext={() => setStep(1)}
                    />
                </div>
            )}
            <div hidden={step !== 1}>
                <LinesStep
                    key={customerIdentity(draft.customer) ?? 'none'}
                    active={step === 1}
                    prefilled={initialDraft !== undefined && !termsDiscarded}
                    lines={draft.lines}
                    replacing={Boolean(replacement)}
                    renderLineExtra={
                        draft.proposalId && renderLineExtra
                            ? (input) => renderLineExtra({ ...input, tradeName: draft.tradeName })
                            : undefined
                    }
                    eligibility={
                        replacement ? replacementEligibility({ eligibility }) : eligibility
                    }
                    userId={draft.customer?.kind === 'EXISTING' ? draft.customer.userId : undefined}
                    onChange={(lines) => change({ lines })}
                    onNext={() => setStep(2)}
                />
            </div>
            {step === 2 && (
                <ItemsStep
                    initialItems={draft.items}
                    onChange={(items) => change({ items })}
                    onNext={() => setStep(3)}
                />
            )}
            <div hidden={step !== 3}>
                <ChargingPanel
                    draftKey={customerIdentity(draft.customer) ?? 'none'}
                    draft={draft}
                    previousNotEnded={currentAgreementEffect({ eligibility }) === 'ENDING'}
                    onChange={change}
                    onNext={(request) => void review({ ...draft, ...request })}
                />
            </div>
            {step === 4 && (
                <>
                    {previewPending && (
                        <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>
                    )}
                    {!preview && !previewPending && (
                        <Button onClick={() => void review(draft)}>
                            {t('admin-billing.agreements.settings.retry')}
                        </Button>
                    )}
                    {preview && request && (
                        <ReviewStep
                            request={request}
                            preview={preview}
                            busy={busy}
                            uncertain={
                                uncertain ||
                                replacement?.notice === 'unverified' ||
                                Boolean(replacement?.gone)
                            }
                            replacing={Boolean(replacement)}
                            customerName={customerName}
                            onOffer={() => void offer()}
                        />
                    )}
                    {conflict && (
                        <Button
                            disabled={busy || conflict === user?.id}
                            onClick={async () => {
                                if (locked.current || conflict === user?.id) return;
                                locked.current = true;
                                setSwitchingCustomer(true);
                                try {
                                    const current = await client.fetchQuery({
                                        ...agreementEligibilityQuery({ userId: conflict }),
                                        staleTime: 0
                                    });
                                    if (draft.customer?.kind === 'NEW')
                                        setCustomerName(draft.customer.email);
                                    change({
                                        // A proposal's terms belong to the same person who
                                        // turns out to have an account: they stay.
                                        ...(draft.proposalId ? {} : createAgreementWizardDraft()),
                                        tradeName: draft.tradeName,
                                        internalNotes: draft.internalNotes,
                                        customer: { kind: 'EXISTING', userId: conflict }
                                    });
                                    setEligibility(current);
                                    proposal.adopt({ draft, userId: conflict });
                                    setCustomerRevision((value) => value + 1);
                                    if (!draft.proposalId) {
                                        setCustomerChanged(true);
                                        setTermsDiscarded(true);
                                    }
                                    setConflict(null);
                                    setError(undefined);
                                    setStep(0);
                                } catch (cause) {
                                    setError(cause);
                                } finally {
                                    locked.current = false;
                                    setSwitchingCustomer(false);
                                }
                            }}
                        >
                            {t(
                                switchingCustomer
                                    ? 'admin-billing.agreements.wizard.loading'
                                    : 'admin-billing.agreements.customer.useExisting'
                            )}
                        </Button>
                    )}
                    {conflict === user?.id && (
                        <p role="alert">
                            {t('admin-billing.agreements.reasons.ADMINISTRATIVE_ACTION_FORBIDDEN')}
                        </p>
                    )}
                    {notFound && (
                        <p role="status">{t('admin-billing.agreements.review.notFound')}</p>
                    )}
                    {uncertain && (
                        <OfferRecoveryNotice
                            found={found}
                            busy={busy}
                            onOpenFound={finish}
                            onRecover={async () => {
                                const request = agreementDraftToRequest({ draft });
                                if (!request || locked.current) return;
                                locked.current = true;
                                try {
                                    const id = await acts.recover.mutateAsync({
                                        body: request,
                                        previousId:
                                            eligibility?.currentAgreement?.agreementId ?? null
                                    });
                                    setError(undefined);
                                    setFound(id);
                                    // Offering again is safe: the server holds one pending
                                    // offer per customer and refuses the second.
                                    if (!id) {
                                        setNotFound(true);
                                        setUncertain(false);
                                    }
                                } catch (cause) {
                                    setError(cause);
                                } finally {
                                    locked.current = false;
                                }
                            }}
                        />
                    )}
                </>
            )}
        </div>
    );
}
