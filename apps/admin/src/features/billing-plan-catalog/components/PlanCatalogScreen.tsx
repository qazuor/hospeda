import type { TranslationKey } from '@repo/i18n';
import type { AdminCatalogPlan, PublishedPlanVersion } from '@repo/schemas';
import { ACCOMMODATION_FAMILIES, VerticalEnum } from '@repo/schemas';
import { Fragment, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors/api-error';
import { useAdminPlanCatalog } from '../hooks/usePlanCatalog';
import { CreatePlanDialog } from './CreatePlanDialog';
import { CyclePriceEditor } from './CyclePriceEditor';
import { PlanVersionForm } from './PlanVersionForm';

/** Table columns, in order. An expanded editor spans all of them. */
const COLUMNS = [
    'plan',
    'family',
    'role',
    'rank',
    'sellable',
    'trialDays',
    'graceDays',
    'allowsPause',
    'inheritsTouristVip',
    'entitlements',
    'limits',
    'cycles',
    'actions'
] as const;

/** Rows shown together, under a heading when the vertical has categories. */
interface PlanGroup {
    /** Translation key of the heading under `planCatalogEditor`; `null` shows none. */
    readonly heading: string | null;
    readonly plans: readonly AdminCatalogPlan[];
}

/**
 * Groups the accommodation plans by category, with the plans that hold a role apart. The other
 * verticals have no categories and stay as one group. Empty groups are left out.
 */
function groupPlans({
    plans,
    vertical
}: {
    readonly plans: readonly AdminCatalogPlan[];
    readonly vertical: VerticalEnum;
}): readonly PlanGroup[] {
    if (vertical !== VerticalEnum.ACCOMMODATION) return [{ heading: null, plans }];
    const groups: readonly PlanGroup[] = [
        ...ACCOMMODATION_FAMILIES.map((family) => ({
            heading: `families.${family}`,
            plans: plans.filter((plan) => plan.family === family)
        })),
        { heading: 'roleGroup', plans: plans.filter((plan) => plan.family === null) }
    ];
    return groups.filter((group) => group.plans.length > 0);
}

/** Lists a selected vertical's plans and opens inline create/version editors. */
export function PlanCatalogScreen() {
    const { t } = useTranslations();
    const tr = (key: string, values?: Record<string, string | number>) =>
        t(key as TranslationKey, values);
    const root = 'admin-billing.planCatalogEditor.';
    const [vertical, setVertical] = useState<VerticalEnum>(VerticalEnum.ACCOMMODATION);
    const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
    const [cyclePricePlanId, setCyclePricePlanId] = useState<string | null>(null);
    const [createOpen, setCreateOpen] = useState(false);
    const [success, setSuccess] = useState<string | null>(null);
    const catalog = useAdminPlanCatalog({ vertical });
    const error =
        catalog.error && isApiError(catalog.error) && catalog.error.status === 403
            ? tr(`${root}errors.forbidden`)
            : tr(`${root}errors.load`);
    const onPublished = (version: PublishedPlanVersion) => {
        setSuccess(tr(`${root}published`, { id: version.id }));
        setEditingPlanId(null);
    };
    return (
        <section
            className="space-y-5"
            data-testid="plan-catalog-screen"
        >
            <p>{tr(`${root}intro`)}</p>
            <div className="flex flex-wrap items-end justify-between gap-3">
                <label className="space-y-1 text-sm">
                    {tr(`${root}vertical`)}
                    <select
                        data-testid="plan-catalog-vertical"
                        className="h-10 min-w-52 rounded-md border bg-background px-3"
                        value={vertical}
                        onChange={(event) => {
                            setVertical(event.target.value as VerticalEnum);
                            setEditingPlanId(null);
                            setCyclePricePlanId(null);
                            setSuccess(null);
                        }}
                    >
                        {Object.values(VerticalEnum).map((value) => (
                            <option
                                key={value}
                                value={value}
                            >
                                {tr(`admin-billing.permanentGrants.verticals.${value}`)}
                            </option>
                        ))}
                    </select>
                </label>
                <Button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                >
                    {tr(`${root}actions.createPlan`)}
                </Button>
            </div>
            {success ? <p role="status">{success}</p> : null}
            {catalog.isLoading ? <p>{tr(`${root}loading`)}</p> : null}
            {catalog.isError ? <p role="alert">{error}</p> : null}
            {catalog.data && catalog.data.plans.length === 0 ? <p>{tr(`${root}empty`)}</p> : null}
            {catalog.data && catalog.data.plans.length > 0 ? (
                <div className="overflow-x-auto">
                    <table
                        data-testid="plan-catalog-table"
                        className="w-full min-w-[1100px] border-collapse text-sm"
                    >
                        <thead>
                            <tr>
                                {COLUMNS.map((column) => (
                                    <th
                                        key={column}
                                        className="border-b p-2 text-left"
                                    >
                                        {tr(`${root}columns.${column}`)}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {groupPlans({ plans: catalog.data.plans, vertical }).map((group) => (
                                <Fragment key={group.heading ?? 'all'}>
                                    {group.heading ? (
                                        <tr>
                                            <th
                                                colSpan={COLUMNS.length}
                                                scope="colgroup"
                                                className="border-b bg-muted p-2 text-left"
                                            >
                                                {tr(`${root}${group.heading}`)}
                                            </th>
                                        </tr>
                                    ) : null}
                                    {group.plans.map((plan) => (
                                        <PlanRow
                                            key={plan.planId}
                                            plan={plan}
                                            editing={editingPlanId === plan.planId}
                                            editingCyclePrice={cyclePricePlanId === plan.planId}
                                            onEdit={() => {
                                                setSuccess(null);
                                                setEditingPlanId(plan.planId);
                                            }}
                                            onCancel={() => setEditingPlanId(null)}
                                            onCyclePrice={() => {
                                                setEditingPlanId(null);
                                                setCyclePricePlanId(plan.planId);
                                            }}
                                            onCancelCyclePrice={() => setCyclePricePlanId(null)}
                                            onPublished={onPublished}
                                            tr={tr}
                                            root={root}
                                        />
                                    ))}
                                </Fragment>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
            <CreatePlanDialog
                open={createOpen}
                vertical={vertical}
                onOpenChange={setCreateOpen}
                onCreated={() => {
                    setSuccess(tr(`${root}createPlan.created`));
                }}
            />
        </section>
    );
}

function PlanRow({
    plan,
    editing,
    editingCyclePrice,
    onEdit,
    onCancel,
    onCyclePrice,
    onCancelCyclePrice,
    onPublished,
    tr,
    root
}: {
    readonly plan: AdminCatalogPlan;
    readonly editing: boolean;
    readonly editingCyclePrice: boolean;
    readonly onEdit: () => void;
    readonly onCancel: () => void;
    readonly onCyclePrice: () => void;
    readonly onCancelCyclePrice: () => void;
    readonly onPublished: (version: PublishedPlanVersion) => void;
    readonly tr: (key: string, values?: Record<string, string | number>) => string;
    readonly root: string;
}) {
    const current = plan.currentVersion;
    const role = plan.role ? tr(`${root}roles.${plan.role}`) : tr(`${root}roles.none`);
    const bool = (value: boolean) => tr(`${root}${value ? 'yes' : 'no'}`);
    return (
        <>
            <tr data-testid={`plan-row-${plan.planId}`}>
                <td className="border-b p-2">{plan.name}</td>
                <td className="border-b p-2">{tr(`${root}families.${plan.family ?? 'none'}`)}</td>
                <td className="border-b p-2">{role}</td>
                <td className="border-b p-2">{current?.rank ?? tr(`${root}noCurrentVersion`)}</td>
                <td className="border-b p-2">
                    {current ? bool(current.sellable) : tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    {current?.trialDays ?? tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    {current?.graceDays ?? tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    {current ? bool(current.allowsPause) : tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    {current ? bool(current.inheritsTouristVip) : tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    {current?.entitlements.length ?? tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    {current?.limits.length ?? tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    {current
                        ? current.cycles.map((cycle) => tr(`${root}cycles.${cycle}`)).join(', ')
                        : tr(`${root}noCurrentVersion`)}
                </td>
                <td className="border-b p-2">
                    <div className="flex flex-wrap gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onEdit}
                        >
                            {tr(`${root}actions.publish`)}
                        </Button>
                        {current?.sellable ? (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={onCyclePrice}
                            >
                                {tr(
                                    `${root}cyclePrice.${current.cycles.length > 0 ? 'action' : 'actionMissing'}`
                                )}
                            </Button>
                        ) : null}
                    </div>
                </td>
            </tr>
            {editing ? (
                <tr>
                    <td
                        colSpan={COLUMNS.length}
                        className="p-2"
                    >
                        <PlanVersionForm
                            plan={plan}
                            onCancel={onCancel}
                            onPublished={onPublished}
                        />
                    </td>
                </tr>
            ) : null}
            {editingCyclePrice && current ? (
                <tr>
                    <td
                        colSpan={COLUMNS.length}
                        className="p-2"
                    >
                        <CyclePriceEditor
                            planVersionId={current.versionId}
                            onClose={onCancelCyclePrice}
                        />
                    </td>
                </tr>
            ) : null}
        </>
    );
}
