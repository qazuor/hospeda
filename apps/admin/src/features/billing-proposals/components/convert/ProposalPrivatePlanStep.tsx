import {
    type CommercialProposalConversion,
    type CommercialProposalLine,
    CreatePrivatePlanRequestSchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    usePrivatePlanOptions,
    usePrivatePlans,
    usePrivatePlanWrites
} from '@/features/billing-agreements/hooks/usePrivatePlans';
import { agreementErrorMessage } from '@/features/billing-agreements/lib/agreement-error-message';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import {
    clipPlanName,
    findEqualPrivatePlan,
    findLineBasePlan,
    privatePlanSlug,
    toPrivatePlanRequest
} from '../../lib/proposal-to-agreement';

/** What is known about the last write: nothing pending, unknown, or confirmed absent. */
type WriteState = 'idle' | 'unverified' | 'notCreated';

const isSlugTaken = (error: unknown) =>
    isApiError(error) &&
    (error.body as { error?: { reason?: unknown } } | null)?.error?.reason ===
        'PRIVATE_PLAN_SLUG_TAKEN';

/**
 * The private plan a proposal line proposes (AC-6.1, AC-6.3). Nothing is written until staff
 * confirms it, and no write is repeated before the plans are read again.
 */
export function ProposalPrivatePlanStep({
    line,
    conversion,
    tradeName,
    selected,
    blocked,
    onSelect
}: {
    readonly line: CommercialProposalLine;
    readonly conversion: Pick<
        CommercialProposalConversion,
        'number' | 'lines' | 'problems' | 'quotedPlans'
    >;
    /** The trade name as typed in the wizard so far. */
    readonly tradeName: string;
    /** The line's chosen plan version, or empty. */
    readonly selected: string;
    readonly blocked: boolean;
    readonly onSelect: (planVersionId: string) => void;
}) {
    const { t } = useTranslations();
    const options = usePrivatePlanOptions({ vertical: line.vertical });
    const plans = usePrivatePlans({ vertical: line.vertical });
    const writes = usePrivatePlanWrites();
    const [state, setState] = useState<WriteState>('idle');
    const [error, setError] = useState<'slugTaken' | 'invalidName' | { cause: unknown } | null>(
        null
    );
    const [busy, setBusy] = useState(false);
    const lock = useRef(false);
    const vertical = t(`admin-billing.subscriptionAdmin.verticals.${line.vertical}`);
    const suggested = clipPlanName({
        name: t('admin-commercial-proposals.convert.plan.suggestedName', {
            business:
                tradeName.trim() ||
                t('admin-commercial-proposals.convert.plan.fallbackBusiness', {
                    number: conversion.number
                }),
            vertical
        })
    });
    // The public plan must still be on the list; what the new plan holds is what was quoted.
    const base = options.data ? findLineBasePlan({ line, options: options.data }) : null;
    const quoted = conversion.quotedPlans.find((row) => row.planVersionId === line.planVersionId);
    const equalIn = (rows: NonNullable<typeof plans.data>['plans'], slug?: string) =>
        base && quoted && options.data
            ? findEqualPrivatePlan({ line, quoted, options: options.data, plans: rows, slug })
            : null;
    const equal = equalIn(plans.data?.plans ?? []);

    /**
     * Reads the plans now and picks the one this name would create, if it is there: another
     * equal plan is only used when staff says so. `null` when the read failed.
     */
    const reread = async (name: string): Promise<'found' | 'absent' | null> => {
        const result = await plans.refetch();
        if (result.isError || !result.data) return null;
        const found = equalIn(result.data.plans, privatePlanSlug({ name }));
        if (!found) return 'absent';
        setState('idle');
        setError(null);
        onSelect(found.currentVersion.planVersionId);
        return 'found';
    };
    /** One write or check at a time, whatever is pressed twice. */
    const exclusively = async (operation: () => Promise<void>) => {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        try {
            await operation();
        } finally {
            lock.current = false;
            setBusy(false);
        }
    };
    const form = useForm({
        defaultValues: { name: null as string | null },
        onSubmit: ({ value, formApi }) =>
            exclusively(async () => {
                if (!base || !quoted) return;
                const name = value.name ?? suggested;
                // Pinned: a later change of the trade name must not give a repeat another slug.
                formApi.setFieldValue('name', name);
                const parsed = CreatePrivatePlanRequestSchema.safeParse(
                    toPrivatePlanRequest({ line, quoted, name })
                );
                if (!parsed.success) {
                    setError('invalidName');
                    return;
                }
                setError(null);
                const before = await reread(name);
                if (before === null) setError({ cause: plans.error });
                if (before !== 'absent') return;
                try {
                    const written = await writes.create.mutateAsync(parsed.data);
                    setState('idle');
                    onSelect(written.planVersionId);
                } catch (cause) {
                    const uncertain = !isApiError(cause) || cause.status >= 500;
                    if (!uncertain && !isSlugTaken(cause)) {
                        setError({ cause });
                        return;
                    }
                    // The write may have landed, or a lost one may be what took the name.
                    const after = await reread(name);
                    if (after === 'found') return;
                    if (isSlugTaken(cause)) {
                        setState('idle');
                        setError('slugTaken');
                    } else setState(after === 'absent' ? 'notCreated' : 'unverified');
                }
            })
    });

    const problems = conversion.problems.flatMap((problem) => {
        const [root, lineIndex, , complementIndex] = problem.path.split('.');
        if (root !== 'lines' || conversion.lines[Number(lineIndex)]?.vertical !== line.vertical)
            return [];
        const name = line.complements[Number(complementIndex)]?.name ?? '';
        return [{ path: problem.path, code: problem.code, name }];
    });
    const loading = options.isPending || plans.isPending;

    return (
        <section className="space-y-3 rounded-md border bg-muted/40 p-3">
            <h4 className="font-medium">{t('admin-commercial-proposals.convert.plan.title')}</h4>
            {problems.map((problem) => (
                <p
                    key={problem.path}
                    role="alert"
                >
                    {t(`admin-commercial-proposals.convert.problems.${problem.code}`, {
                        vertical,
                        name: problem.name
                    })}
                </p>
            ))}
            {blocked && <p role="alert">{t('admin-commercial-proposals.convert.plan.blocked')}</p>}
            {line.complements.length > 0 && (
                <ul className="text-sm">
                    {line.complements.map((complement) => (
                        <li key={complement.addonVersionId}>
                            {t('admin-commercial-proposals.convert.plan.complement', {
                                name: complement.name,
                                quantity: complement.quantity
                            })}
                        </li>
                    ))}
                </ul>
            )}
            {selected ? (
                <p role="status">{t('admin-commercial-proposals.convert.plan.chosen')}</p>
            ) : loading ? (
                <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>
            ) : options.error ? (
                <div role="alert">
                    <p>{agreementErrorMessage({ error: options.error, t })}</p>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => void options.refetch()}
                    >
                        {t('admin-commercial-proposals.convert.retry')}
                    </Button>
                </div>
            ) : base && quoted ? (
                <div className="space-y-3">
                    {equal && (
                        <div className="space-y-2">
                            <p>
                                {t('admin-commercial-proposals.convert.plan.existing', {
                                    name: equal.name
                                })}
                            </p>
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => onSelect(equal.currentVersion.planVersionId)}
                            >
                                {t('admin-commercial-proposals.convert.plan.useExisting', {
                                    name: equal.name
                                })}
                            </Button>
                            <p>{t('admin-commercial-proposals.convert.plan.orCreate')}</p>
                        </div>
                    )}
                    <form
                        className="space-y-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void form.handleSubmit();
                        }}
                    >
                        <p className="text-muted-foreground text-sm">
                            {t('admin-commercial-proposals.convert.plan.help')}
                        </p>
                        <form.Field name="name">
                            {(field) => (
                                <>
                                    <Label htmlFor={`proposal-plan-${line.vertical}`}>
                                        {t('admin-commercial-proposals.convert.plan.name')}
                                    </Label>
                                    <Input
                                        id={`proposal-plan-${line.vertical}`}
                                        maxLength={120}
                                        // The same name keeps a repeat from making a second plan.
                                        disabled={busy || state !== 'idle'}
                                        value={field.state.value ?? suggested}
                                        onChange={(event) => {
                                            setError(null);
                                            field.handleChange(event.target.value);
                                        }}
                                    />
                                </>
                            )}
                        </form.Field>
                        {state !== 'idle' && (
                            <p role="alert">
                                {t(
                                    `admin-commercial-proposals.convert.plan.${state === 'unverified' ? 'unconfirmed' : 'notCreated'}`
                                )}
                            </p>
                        )}
                        {error && (
                            <p role="alert">
                                {typeof error === 'string'
                                    ? t(`admin-commercial-proposals.convert.plan.${error}`)
                                    : agreementErrorMessage({ error: error.cause, t })}
                            </p>
                        )}
                        {state === 'unverified' ? (
                            <Button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                    void exclusively(async () => {
                                        const name = form.state.values.name ?? suggested;
                                        if ((await reread(name)) === 'absent') {
                                            setState('notCreated');
                                        }
                                    })
                                }
                            >
                                {t('admin-commercial-proposals.convert.plan.checkAgain')}
                            </Button>
                        ) : (
                            <Button
                                type="submit"
                                disabled={busy}
                            >
                                {t(
                                    busy
                                        ? 'admin-commercial-proposals.convert.plan.creating'
                                        : 'admin-commercial-proposals.convert.plan.create'
                                )}
                            </Button>
                        )}
                    </form>
                </div>
            ) : (
                <p role="alert">{t('admin-commercial-proposals.convert.plan.baseMissing')}</p>
            )}
        </section>
    );
}
