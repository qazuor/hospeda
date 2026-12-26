import {
    type CommercialProposalCycle,
    type CommercialProposalLocale,
    type CommercialProposalOptions,
    type CommercialProposalPaymentMethod,
    VerticalEnum
} from '@repo/schemas';
import {
    createUnselectedLine,
    findPlanOption,
    findVerticalOption,
    isProposalLineAdjusted,
    lineWithPlan,
    type ProposalFormLine
} from './proposal-form-line';
import {
    discardProposalNumericDrafts,
    getProposalNumericBlockers,
    type ProposalNumericDraft,
    parseAmountMinor
} from './proposal-form-numbers';

/** Complete controlled state of the commercial proposal builder. */
export interface ProposalForm {
    readonly recipientName: string;
    readonly recipientEmail: string;
    readonly recipientCompany: string;
    readonly linkedUserId: string | null;
    readonly locale: CommercialProposalLocale;
    readonly lines: readonly ProposalFormLine[];
    readonly items: readonly string[];
    readonly itemIds?: readonly string[];
    readonly nextItemId?: number;
    readonly amount: string;
    readonly numericDrafts?: readonly ProposalNumericDraft[];
    readonly amountTouched?: boolean;
    readonly cycle: CommercialProposalCycle;
    readonly paymentMethod: CommercialProposalPaymentMethod;
    readonly validityDays: number;
    readonly conditionsText: string;
    readonly conditions: 'keep' | 'current';
}

/** Settings used only when a brand-new proposal is initialized. */
export interface ProposalFormDefaults {
    readonly validityDays: number;
    readonly conditionsText: string;
    readonly locale?: CommercialProposalLocale;
}

/** Creates a new proposal, including the optional Partner suggestion. */
export function createEmptyProposalForm({
    options,
    defaults
}: {
    readonly options: CommercialProposalOptions;
    readonly defaults: ProposalFormDefaults;
}): ProposalForm {
    const partner = findVerticalOption({ options, vertical: VerticalEnum.PARTNER });
    const lines =
        partner && partner.plans.length > 0
            ? [createUnselectedLine({ vertical: VerticalEnum.PARTNER, suggested: true })]
            : [];
    return {
        recipientName: '',
        recipientEmail: '',
        recipientCompany: '',
        linkedUserId: null,
        locale: defaults.locale ?? 'es',
        lines,
        items: [],
        amount: '',
        cycle: 'monthly',
        paymentMethod: 'CARD',
        validityDays: defaults.validityDays,
        conditionsText: defaults.conditionsText,
        conditions: 'current'
    };
}

/** Verticals not already represented in the form. */
export function getAvailableVerticals({
    form,
    options
}: {
    readonly form: ProposalForm;
    readonly options: CommercialProposalOptions;
}) {
    const used = new Set(form.lines.map(({ vertical }) => vertical));
    return options.verticals.filter(
        ({ vertical, plans }) => !used.has(vertical) && plans.length > 0
    );
}

/** Adds one unused vertical without choosing a plan. */
export function addLine({
    form,
    vertical,
    options
}: {
    readonly form: ProposalForm;
    readonly vertical: VerticalEnum;
    readonly options: CommercialProposalOptions;
}): ProposalForm {
    if (!getAvailableVerticals({ form, options }).some((entry) => entry.vertical === vertical)) {
        return form;
    }
    return { ...form, lines: [...form.lines, createUnselectedLine({ vertical })] };
}

/** Removes a line. A removed suggestion is not recreated in this form session. */
export function removeLine({
    form,
    index
}: {
    readonly form: ProposalForm;
    readonly index: number;
}) {
    const line = form.lines[index];
    return {
        ...(line ? discardProposalNumericDrafts({ form, vertical: line.vertical }) : form),
        lines: form.lines.filter((_, lineIndex) => lineIndex !== index)
    };
}

function replaceLine({
    form,
    index,
    line
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly line: ProposalFormLine;
}): ProposalForm {
    return {
        ...form,
        lines: form.lines.map((current, lineIndex) => (lineIndex === index ? line : current))
    };
}

/** Selects a base plan and loads all of its commercial values. */
export function changeBasePlan({
    form,
    index,
    planVersionId,
    options
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly planVersionId: string;
    readonly options: CommercialProposalOptions;
}): ProposalForm {
    const line = form.lines[index];
    if (!line) return form;
    const plan = findPlanOption({ options, vertical: line.vertical, planVersionId });
    return plan
        ? replaceLine({
              form: discardProposalNumericDrafts({ form, vertical: line.vertical }),
              index,
              line: lineWithPlan({ line, plan })
          })
        : form;
}

/** Enables or disables an allowed entitlement. */
export function toggleEntitlement({
    form,
    index,
    key,
    enabled,
    options
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly key: string;
    readonly enabled: boolean;
    readonly options: CommercialProposalOptions;
}): ProposalForm {
    const line = form.lines[index];
    const option =
        line &&
        findVerticalOption({ options, vertical: line.vertical })?.entitlements.find(
            (entry) => entry.key === key
        );
    if (!line || !option || !line.planVersionId) return form;
    const existing = line.entitlements.find((entry) => entry.key === key);
    const previous =
        line.disabledEntitlements?.find((entry) => entry.key === key) ??
        line.baseEntitlements.find((entry) => entry.key === key);
    const entitlements = enabled
        ? existing
            ? line.entitlements
            : [
                  ...line.entitlements,
                  { key, quota: previous ? previous.quota : option.metered ? 0 : null }
              ]
        : line.entitlements.filter((entry) => entry.key !== key);
    const disabledEntitlements = (line.disabledEntitlements ?? []).filter(
        (entry) => entry.key !== key
    );
    if (!enabled && existing) disabledEntitlements.push(existing);
    return replaceLine({ form, index, line: { ...line, entitlements, disabledEntitlements } });
}

/** Sets the quota of an enabled, metered entitlement. */
export function setQuota({
    form,
    index,
    key,
    quota,
    options
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly key: string;
    readonly quota: number | null;
    readonly options: CommercialProposalOptions;
}): ProposalForm {
    const line = form.lines[index];
    const option =
        line &&
        findVerticalOption({ options, vertical: line.vertical })?.entitlements.find(
            (entry) => entry.key === key
        );
    if (!line || !option?.metered || (quota !== null && (!Number.isInteger(quota) || quota < 0)))
        return form;
    return replaceLine({
        form,
        index,
        line: {
            ...line,
            entitlements: line.entitlements.map((entry) =>
                entry.key === key ? { ...entry, quota } : entry
            )
        }
    });
}

/** Sets an allowed non-negative limit. */
export function setLimit({
    form,
    index,
    key,
    value,
    options
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly key: string;
    readonly value: number;
    readonly options: CommercialProposalOptions;
}): ProposalForm {
    const line = form.lines[index];
    const allowed =
        line &&
        findVerticalOption({ options, vertical: line.vertical })?.limits.some(
            (entry) => entry.key === key
        );
    if (!line || !allowed || !Number.isInteger(value) || value < 0) return form;
    const hasLimit = line.limits.some((entry) => entry.key === key);
    const absentBase = !line.baseLimits.some((entry) => entry.key === key);
    const limits =
        absentBase && value === 0
            ? line.limits.filter((entry) => entry.key !== key)
            : hasLimit
              ? line.limits.map((entry) => (entry.key === key ? { ...entry, value } : entry))
              : [...line.limits, { key, value }];
    return replaceLine({ form, index, line: { ...line, limits } });
}

/** Restores all entitlement and limit values from the selected plan. */
export function restoreLine({
    form,
    index
}: {
    readonly form: ProposalForm;
    readonly index: number;
}): ProposalForm {
    const line = form.lines[index];
    return line && !line.baseUnavailable
        ? replaceLine({
              form: discardProposalNumericDrafts({
                  form,
                  vertical: line.vertical,
                  kinds: ['quota', 'limit']
              }),
              index,
              line: {
                  ...line,
                  entitlements: line.baseEntitlements,
                  limits: line.baseLimits,
                  disabledEntitlements: []
              }
          })
        : form;
}

/** Adds an allowed complement once. */
export function addComplement({
    form,
    index,
    addonVersionId,
    options
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly addonVersionId: string;
    readonly options: CommercialProposalOptions;
}): ProposalForm {
    const line = form.lines[index];
    const allowed =
        line &&
        findVerticalOption({ options, vertical: line.vertical })?.complements.some(
            (entry) => entry.addonVersionId === addonVersionId
        );
    if (
        !line ||
        !allowed ||
        line.complements.some((entry) => entry.addonVersionId === addonVersionId)
    )
        return form;
    return replaceLine({
        form,
        index,
        line: { ...line, complements: [...line.complements, { addonVersionId, quantity: 1 }] }
    });
}

/** Removes a complement without changing any other line values. */
export function removeComplement({
    form,
    index,
    addonVersionId
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly addonVersionId: string;
}): ProposalForm {
    const line = form.lines[index];
    return line
        ? replaceLine({
              form: discardProposalNumericDrafts({
                  form,
                  vertical: line.vertical,
                  kinds: ['quantity'],
                  key: addonVersionId
              }),
              index,
              line: {
                  ...line,
                  complements: line.complements.filter(
                      (entry) => entry.addonVersionId !== addonVersionId
                  )
              }
          })
        : form;
}

/** Updates complement quantity while respecting whether the catalog permits it. */
export function setComplementQuantity({
    form,
    index,
    addonVersionId,
    quantity,
    options
}: {
    readonly form: ProposalForm;
    readonly index: number;
    readonly addonVersionId: string;
    readonly quantity: number;
    readonly options: CommercialProposalOptions;
}): ProposalForm {
    const line = form.lines[index];
    const complement =
        line &&
        findVerticalOption({ options, vertical: line.vertical })?.complements.find(
            (entry) => entry.addonVersionId === addonVersionId
        );
    if (
        !line ||
        !complement ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        (!complement.allowsQuantity && quantity !== 1)
    )
        return form;
    return replaceLine({
        form,
        index,
        line: {
            ...line,
            complements: line.complements.map((entry) =>
                entry.addonVersionId === addonVersionId ? { ...entry, quantity } : entry
            )
        }
    });
}

/** Adds one free-text item without exceeding the contract maximum. */
export function addItem({
    form,
    item = ''
}: {
    readonly form: ProposalForm;
    readonly item?: string;
}): ProposalForm {
    const nextId = form.nextItemId ?? form.items.length;
    return form.items.length >= 20
        ? form
        : {
              ...form,
              items: [...form.items, item],
              itemIds: [...getProposalItemIds({ form }), `item-${nextId}`],
              nextItemId: nextId + 1
          };
}

/** Stable identities for free-text rows, independent of text and position after edits. */
export function getProposalItemIds({ form }: { readonly form: ProposalForm }): readonly string[] {
    return form.itemIds ?? form.items.map((_, index) => `item-${index}`);
}

/** Moves an item to another valid position. */
export function moveItem({
    form,
    from,
    to
}: {
    readonly form: ProposalForm;
    readonly from: number;
    readonly to: number;
}): ProposalForm {
    if (from === to || form.items[from] === undefined || to < 0 || to >= form.items.length)
        return form;
    const items = [...form.items];
    const [item] = items.splice(from, 1);
    if (item === undefined) return form;
    items.splice(to, 0, item);
    const itemIds = [...getProposalItemIds({ form })];
    const [id] = itemIds.splice(from, 1);
    if (id === undefined) return form;
    itemIds.splice(to, 0, id);
    return { ...form, items, itemIds };
}

/** Returns blockers that must be resolved before serializing a draft. */
export function getProposalFormBlockers({
    form
}: {
    readonly form: ProposalForm;
}): readonly string[] {
    return [
        ...form.lines.flatMap((line, index) =>
            line.planVersionId ? [] : [`lines.${index}.planVersionId`]
        ),
        ...getProposalNumericBlockers({ form })
    ];
}

/** Non-blocking commercial warnings for the current state. */
export function getProposalFormWarnings({
    form,
    options
}: {
    readonly form: ProposalForm;
    readonly options: CommercialProposalOptions;
}): readonly ('TOURIST_VIP_OVERLAP' | 'CARD_AMOUNT_OUT_OF_BOUNDS')[] {
    const hasTourist = form.lines.some(({ vertical }) => vertical === VerticalEnum.TOURIST);
    const inheritsVip = form.lines.some(
        (line) =>
            line.planVersionId &&
            findPlanOption({ options, vertical: line.vertical, planVersionId: line.planVersionId })
                ?.inheritsTouristVip
    );
    const amountMinor = parseAmountMinor({ amount: form.amount });
    const outsideCardBounds =
        form.paymentMethod === 'CARD' &&
        amountMinor !== null &&
        (amountMinor < options.cardAmountBounds.floorMinor ||
            amountMinor > options.cardAmountBounds.ceilingMinor);
    return [
        ...(hasTourist && inheritsVip ? ['TOURIST_VIP_OVERLAP' as const] : []),
        ...(outsideCardBounds ? ['CARD_AMOUNT_OUT_OF_BOUNDS' as const] : [])
    ];
}

export { parseAmountMinor } from './proposal-form-numbers';

/** Whether one line differs from its selected base plan. */
export { isProposalLineAdjusted };
