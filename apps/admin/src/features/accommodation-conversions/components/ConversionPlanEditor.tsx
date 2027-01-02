import {
    type ConversionAdminDetail,
    type ConversionPlan,
    type OwnerUnits,
    type PriceCurrencyEnum,
    SaveConversionPlanInputSchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useEffect, useRef, useState } from 'react';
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
import { type ConversionListingData, isApprovedPhoto } from '../hooks/useConversionListings';
import { isWithOwner, type PlanBasis, useSaveConversionPlan } from '../hooks/useConversions';
import {
    ConversionSaveError,
    describePlanIssues,
    describeSaveError,
    type PlanFailure
} from '../utils/conversion-errors';
import { readConversionFacts } from '../utils/conversion-facts';
import { openPlan } from '../utils/plan-fit';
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
    readonly detail: ConversionAdminDetail;
    /** The plan the API proposes for the listings as they are now. */
    readonly proposal: ConversionPlan;
    /** The listings of the conversion, by id. */
    readonly listings: ReadonlyMap<string, ConversionListingData>;
    /** The units of a target that already is a complex or hotel. */
    readonly existing: OwnerUnits | null;
    /** The currency that target sells in. */
    readonly existingCurrency: PriceCurrencyEnum | null;
    /** Opens the editor again over what is saved now, losing what was written. */
    readonly onReload: () => void;
}

/**
 * Prepares the plan of a conversion (HOS-55, U13.14), starting from the saved one or from the
 * proposal. Nothing changes in the listings: saving only keeps the plan.
 *
 * It works over what it was opened with and does not follow later reads, so nobody loses what they
 * wrote. Before saving, the conversion is read again: a plan somebody else saved is never replaced.
 */
export function ConversionPlanEditor({
    detail,
    proposal,
    listings,
    existing,
    existingCurrency,
    onReload
}: ConversionPlanEditorProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const savePlan = useSaveConversionPlan({ id: detail.id });
    const [opened] = useState(() => {
        const facts = readConversionFacts({
            proposal,
            targetId: detail.targetAccommodationId,
            isExistingTarget: existing !== null
        });
        const all = [...listings.values()];
        return {
            facts,
            listings,
            existing,
            existingCurrency,
            ...openPlan({
                saved: detail.plan,
                facts,
                existingGroupIds: new Set(existing?.groups.map(({ id }) => id)),
                featureIds: new Set(all.flatMap(({ features }) => features.map(({ id }) => id))),
                approvedPhotoIds: new Set(
                    all.flatMap(({ photos }) => photos.filter(isApprovedPhoto).map(({ id }) => id))
                )
            })
        };
    });
    const { facts } = opened;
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
        try {
            const saved = await savePlan.mutateAsync({ plan, basis });
            setBasis({ preparedAt: saved.preparedAt, status: saved.status });
            setSavedPlan(form.state.values.draft.plan);
            setIsSavedOnce(true);
            addToast({ message: t(`${ROOT}.saved`), variant: 'success' });
        } catch (error) {
            if (error instanceof ConversionSaveError && error.status) {
                // It was sent or accepted meanwhile, with this same plan: ask again knowing it.
                setBasis((now) => ({ ...now, status: error.status ?? now.status }));
                setIsAsking(true);
                return;
            }
            setFailure(describeSaveError({ error, plan, t }));
        } finally {
            isSending.current = false;
        }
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
        setFailure((now) => (now?.isStale ? now : null));
    };
    const isBusy = savePlan.isPending;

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
                        existingCurrency: opened.existingCurrency
                    });
                    const block = {
                        plan,
                        facts,
                        listings: opened.listings,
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
                                existing={opened.existing}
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
                            <AmenitiesBlock {...block} />
                            <FeaturesBlock {...block} />
                            <PhotosBlock {...block} />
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
                    {failure.isStale ? (
                        <>
                            <p>{t(`${ROOT}.reloadWarning`)}</p>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={onReload}
                            >
                                {t(`${ROOT}.reload`)}
                            </Button>
                        </>
                    ) : null}
                </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    ref={saveButton}
                    type="submit"
                    disabled={isBusy || failure?.isStale === true}
                >
                    {t(`${ROOT}.${isBusy ? 'saving' : 'save'}`)}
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
