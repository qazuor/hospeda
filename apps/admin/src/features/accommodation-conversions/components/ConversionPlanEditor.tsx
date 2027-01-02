import { type ConversionPlan, SaveConversionPlanInputSchema } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useEffect, useMemo, useRef, useState } from 'react';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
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
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useFormValues } from '@/lib/forms/form-store';
import { isApprovedPhoto } from '../hooks/useConversionListings';
import type { ConversionSnapshot, SnapshotReading } from '../hooks/useConversionSnapshot';
import { isWithOwner, type PlanBasis, useSaveConversionPlan } from '../hooks/useConversions';
import type { EditorState } from '../utils/conversion-actions';
import {
    ConversionSaveError,
    describePlanIssues,
    describeReadError,
    describeSaveError,
    type PlanFailure
} from '../utils/conversion-errors';
import { readConversionFacts } from '../utils/conversion-facts';
import { openPlan, refitPlan } from '../utils/plan-fit';
import type { ConversionDraft } from '../utils/plan-groups';
import { readConversionCurrency } from '../utils/plan-money';
import { AmenitiesBlock, FeaturesBlock } from './AmenitiesBlock';
import { CategoryBlock } from './CategoryBlock';
import { AddressesBlock, PricesBlock } from './CorrectionsBlocks';
import { GroupsBlock } from './GroupsBlock';
import { PhotosBlock } from './PhotosBlock';

const ROOT = 'admin-pages.accommodationConversions.editor';

/** Props of {@link ConversionPlanEditor}. */
export interface ConversionPlanEditorProps {
    /** What it is opened with. It does not follow later values. */
    readonly snapshot: ConversionSnapshot;
    /** Reads the conversion and its listings again, without touching the editor. */
    readonly onReread: () => Promise<SnapshotReading>;
    /** Opens the editor again over what was just read, losing what was written. */
    readonly onReopen: (snapshot: ConversionSnapshot | null) => void;
    /** An action of the conversion is on its way: nothing is changed meanwhile. */
    readonly isLocked?: boolean;
    /** Tells whether what is on the screen is what is saved. */
    readonly onStateChange?: (state: Exclude<EditorState, string>) => void;
}

/** What the plan is made of, as it was read. */
function readParts({ detail, proposal, listings, existing }: ConversionSnapshot) {
    const all = [...listings.values()];
    return {
        facts: readConversionFacts({
            proposal,
            targetId: detail.targetAccommodationId,
            isExistingTarget: existing !== null
        }),
        existingGroupIds: new Set<string>(existing?.groups.map(({ id }) => id)),
        featureIds: new Set(all.flatMap(({ features }) => features.map(({ id }) => id))),
        approvedPhotoIds: new Set<string>(
            all.flatMap(({ photos }) => photos.filter(isApprovedPhoto).map(({ id }) => id))
        )
    };
}

/**
 * Prepares the plan of a conversion (HOS-55, U13.14), starting from the saved one or from the
 * proposal. Nothing changes in the listings: saving only keeps the plan.
 *
 * It works over what it was opened with and does not follow later reads, so nobody loses what they
 * wrote. Before saving, the conversion is read again: a plan somebody else saved is never replaced.
 * When a listing changed meanwhile, its data is read again and the plan on the screen is adjusted.
 */
export function ConversionPlanEditor({
    snapshot: openedWith,
    onReread,
    onReopen,
    isLocked = false,
    onStateChange
}: ConversionPlanEditorProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const [snapshot, setSnapshot] = useState(openedWith);
    const { detail, listings, existing } = snapshot;
    const savePlan = useSaveConversionPlan({ id: detail.id });
    const [opened] = useState(() => openPlan({ ...readParts(openedWith), saved: detail.plan }));
    const facts = useMemo(() => readParts(snapshot).facts, [snapshot]);
    /** What the listings have since the plan was adjusted. */
    const [newIds, setNewIds] = useState<ReadonlySet<string>>(new Set());
    const [isRefitted, setIsRefitted] = useState(false);
    const [isCoverLost, setIsCoverLost] = useState(false);
    const [isReading, setIsReading] = useState(false);
    const [readError, setReadError] = useState<string | null>(null);
    const [basis, setBasis] = useState<PlanBasis>({
        preparedAt: detail.preparedAt,
        status: detail.status
    });
    // A proposal nobody saved is not a change, but it can be saved as it is.
    const [savedPlan, setSavedPlan] = useState(opened.draft.plan);
    const [isSavedOnce, setIsSavedOnce] = useState(opened.origin === 'saved');
    const [failure, setFailure] = useState<PlanFailure | null>(null);
    const [isAsking, setIsAsking] = useState(false);
    const isSending = useRef(false);
    const alertRef = useRef<HTMLDivElement>(null);
    const saveButton = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (failure) alertRef.current?.focus();
    }, [failure]);

    async function send(plan: ConversionPlan): Promise<void> {
        // A second click may come before the button is disabled.
        if (isSending.current) return;
        isSending.current = true;
        setReadError(null);
        try {
            const saved = await savePlan.mutateAsync({ plan, basis });
            setBasis({ preparedAt: saved.preparedAt, status: saved.status });
            setSavedPlan(form.state.values.draft.plan);
            setIsSavedOnce(true);
            setIsRefitted(false);
            setNewIds(new Set());
            addToast({ message: t(`${ROOT}.saved`), variant: 'success' });
        } catch (error) {
            if (error instanceof ConversionSaveError && error.status) {
                // It was sent or accepted meanwhile, with this same plan: ask again knowing it.
                setBasis((now) => ({ ...now, status: error.status ?? now.status }));
                setIsAsking(true);
                return;
            }
            const next = describeSaveError({ error, plan, t });
            if (next.exit === 'refit') await refit(next);
            else setFailure(next);
        } finally {
            isSending.current = false;
        }
    }

    /** Reads everything again. What is on the screen stays when it cannot. */
    async function read(): Promise<SnapshotReading> {
        setReadError(null);
        setIsReading(true);
        const reading = await onReread();
        setIsReading(false);
        if (!reading.ok) setReadError(describeReadError({ error: reading.error, t }).message);
        return reading;
    }

    /**
     * Adjusts the plan on the screen to what the listings have now, after a refusal about them.
     * In a second attempt, what was in the way may be gone: then the plan is good as it is.
     */
    async function refit(refusal: PlanFailure, isRetry = false): Promise<void> {
        const reading = await read();
        // Another object, so that the message takes the focus the button lost.
        if (!reading.ok) return setFailure({ ...refusal });
        const { draft } = form.state.values;
        const fitted =
            reading.snapshot &&
            refitPlan({
                ...readParts(reading.snapshot),
                draft: draft as ConversionDraft,
                before: facts
            });
        // Adjusting it did not help, or it is of other listings: only the last version is left.
        if (!reading.snapshot || !fitted || !(fitted.isChanged || isRetry))
            return setFailure({ ...refusal, exit: 'reload' });
        setSnapshot(reading.snapshot);
        setNewIds(fitted.newIds);
        setIsCoverLost(fitted.isCoverLost);
        setIsRefitted(true);
        form.setFieldValue('draft', fitted.draft as never);
        setFailure({ ...refusal, exit: 'edit' });
    }

    async function reload(): Promise<void> {
        const reading = await read();
        if (reading.ok) onReopen(reading.snapshot);
        else setFailure((now) => now && { ...now });
    }

    /** Checks the plan with the schema of the API: what is sent is what it takes. */
    function check(): ConversionPlan | null {
        const { plan } = form.state.values.draft;
        const parsed = SaveConversionPlanInputSchema.safeParse({ plan });
        if (parsed.success) return parsed.data.plan;
        const issues = parsed.error.issues.map(({ path, message }) => ({
            path: path.slice(1),
            message
        }));
        setFailure(describePlanIssues({ issues, plan, t }));
        return null;
    }

    const form = useForm({
        defaultValues: { draft: opened.draft } as { draft: ConversionDraft },
        onSubmit: async () => {
            setFailure(null);
            const plan = check();
            if (!plan) return;
            if (isWithOwner(basis.status)) setIsAsking(true);
            else await send(plan);
        }
    });

    const changeDraft = (draft: ConversionDraft): void => {
        form.setFieldValue('draft', draft as never);
        setFailure((now) => (now?.exit === 'reload' ? now : null));
    };
    const isBusy = savePlan.isPending || isReading || isLocked;
    const shownPlan = (useFormValues({ form }).draft as ConversionDraft).plan;
    // While it is being saved or read, what will end up saved is not known yet.
    const isUnsaved = !isSavedOnce || shownPlan !== savedPlan || savePlan.isPending || isReading;
    const preparedAt = basis.preparedAt?.getTime() ?? null;

    useEffect(() => {
        onStateChange?.({ isUnsaved, preparedAt, status: basis.status });
    }, [isUnsaved, preparedAt, basis.status, onStateChange]);

    return (
        <form
            noValidate
            className="space-y-6"
            onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void form.handleSubmit();
            }}
        >
            <UnsavedChangesGuard
                isDirty={() => form.state.values.draft.plan !== savedPlan}
                isSaving={() => false}
            />
            {isWithOwner(basis.status) ? (
                <p className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
                    {t(`${ROOT}.withOwner.${basis.status === 'ACCEPTED' ? 'ACCEPTED' : 'SENT'}`)}
                </p>
            ) : null}
            {isSavedOnce ? null : (
                <p className="rounded-md border p-3 text-sm">
                    {t(`${ROOT}.origin.${opened.origin === 'saved' ? 'adjusted' : opened.origin}`)}
                </p>
            )}
            <form.Subscribe selector={(state) => state.values}>
                {({ draft: current }) => {
                    const draft = current as ConversionDraft;
                    const { plan } = draft;
                    const { currency, mismatchedIds } = readConversionCurrency({
                        plan,
                        facts,
                        existingCurrency: snapshot.existingCurrency
                    });
                    const block = {
                        plan,
                        facts,
                        listings,
                        isDisabled: isBusy,
                        onPlanChange: (next: ConversionPlan) =>
                            changeDraft({ ...form.state.values.draft, plan: next })
                    };
                    return (
                        <>
                            <CategoryBlock {...block} />
                            <GroupsBlock
                                {...block}
                                draft={draft}
                                existing={existing}
                                currency={currency}
                                unitErrors={failure?.unitErrors ?? {}}
                                onDraftChange={changeDraft}
                            />
                            <PricesBlock
                                {...block}
                                currency={currency}
                                mismatchedIds={mismatchedIds}
                            />
                            <AddressesBlock {...block} />
                            <AmenitiesBlock
                                {...block}
                                newIds={newIds}
                            />
                            <FeaturesBlock {...block} />
                            <PhotosBlock
                                {...block}
                                newIds={newIds}
                            />
                        </>
                    );
                }}
            </form.Subscribe>
            {failure ? (
                <div
                    ref={alertRef}
                    role="alert"
                    tabIndex={-1}
                    className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
                >
                    <p className="font-medium">{t(`${ROOT}.notSaved`)}</p>
                    <ul className="list-disc pl-5">
                        {failure.messages.map((message) => (
                            <li key={message}>{message}</li>
                        ))}
                    </ul>
                    {isRefitted && failure.exit === 'edit' ? <p>{t(`${ROOT}.refitted`)}</p> : null}
                    {isRefitted && isCoverLost && failure.exit === 'edit' ? (
                        <p>{t(`${ROOT}.coverLost`)}</p>
                    ) : null}
                    {failure.exit === 'reload' ? <p>{t(`${ROOT}.reloadWarning`)}</p> : null}
                    {readError ? <p className="text-destructive">{readError}</p> : null}
                    {failure.exit === 'edit' ? null : (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() =>
                                void (failure.exit === 'refit' ? refit(failure, true) : reload())
                            }
                        >
                            {t(`${ROOT}.${failure.exit === 'refit' ? 'readListings' : 'reload'}`)}
                        </Button>
                    )}
                </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    ref={saveButton}
                    type="submit"
                    disabled={isBusy || failure?.exit === 'reload'}
                >
                    {t(`${ROOT}.${isReading ? 'reading' : savePlan.isPending ? 'saving' : 'save'}`)}
                </Button>
                <p className="text-muted-foreground text-sm">{t(`${ROOT}.nothingChanges`)}</p>
            </div>
            <AlertDialog
                open={isAsking}
                onOpenChange={setIsAsking}
            >
                <AlertDialogContent
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        saveButton.current?.focus();
                    }}
                >
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t(`${ROOT}.confirm.title`)}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {t(
                                `${ROOT}.confirm.${basis.status === 'ACCEPTED' ? 'ACCEPTED' : 'SENT'}`
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t(`${ROOT}.confirm.cancel`)}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                const plan = check();
                                if (plan) void send(plan);
                            }}
                        >
                            {t(`${ROOT}.confirm.accept`)}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </form>
    );
}
