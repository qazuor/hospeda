/**
 * HOS-3528: public listing queries filter visibility; ID-taking acts refuse private versions.
 * Covers select/selectDistinct/selectDistinctOn, all four joins, relational findMany,
 * relational findFirst, count/$count and literal bracket access. A missing or unprovable WHERE is a listing.
 * Identity-bound eq/inArray predicates are allowed outside mandatory public readers.
 * Blind spots: raw SQL queries, imported/renamed table aliases, computed (nonliteral)
 * property names, query builders split across variables, CTE/subquery aliases and indirect
 * helper calls. Dynamic/SQL predicates on a recognized table fail closed unless inventoried;
 * this guard cannot prove their safety. Relational callback aliases also need an inventory
 * entry. This syntax guard is complemented by real DB/API tests.
 * Queries are checked individually, not by searching an entire file for one PUBLIC literal.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const MODEL = 'packages/db/src/models/plan-catalog/plan-catalog.model.ts';
const SERVICES = 'packages/service-core/src/services/';

/** Known public listing entry points; renaming or deleting one requires reviewing this contract. */
export const PUBLIC_READERS: Readonly<Record<string, readonly string[]>> = {
    [MODEL]: ['findSellableCurrentVersions'],
    [`${SERVICES}plan-catalog/plan-catalog.admin-reader.ts`]: ['readAdminPlanCatalog'],
    [`${SERVICES}plan-catalog/plan-publication.reader.ts`]: ['loadCatalog'],
    [`${SERVICES}billing/plan-migration/plan-migration-options.service.ts`]: [
        'listPlanMigrationOptions'
    ],
    [`${SERVICES}billing/plan-migration/plan-migration-retired-versions.service.ts`]: [
        'listRetiredPlanVersions'
    ]
};

/** Every act must retain its explicit typed refusal inside the named function. */
export const PRIVATE_REFUSALS: Readonly<Record<string, readonly string[]>> = {
    [`${SERVICES}billing/grant/permanent-grant-floor.ts`]: ['assertAnchorFloorsAcceptable'],
    [`${SERVICES}billing/pricing/cycle-price.service.ts`]: ['previewCyclePrice', 'setCyclePrice'],
    [`${SERVICES}billing/plan-migration/plan-migration-validation.ts`]: [
        'validatePlanMigrationVersions'
    ],
    [`${SERVICES}plan-catalog/plan-publication.service.ts`]: [
        'previewPlanVersion',
        'publishPlanVersion'
    ]
};

/** Exceptions are scoped to a named reader, with a reason; a renamed reader loses its exemption. */
export const PRIVATE_READER_INVENTORY: Readonly<Record<string, string>> = {
    'apps/api/src/services/billing-agreement/read-admin-agreements.ts#readAdminAgreement':
        'Permission-gated staff detail reads the immutable private plan anchors of one agreement.',
    'packages/db/src/models/creation-sweep/creation-sweep.model.ts#listPendingCreationPage':
        'Internal pending-subscription sweep joins its anchored billing option, not catalog offers.',
    'packages/seed/src/example/billingCatalog.seed.ts#seedBillingCatalog':
        'Existence probe prevents demo seeding over any existing catalog; no catalog response.',
    [`${SERVICES}billing/coverage/grant-anchors.ts#readLiveGrantAnchors`]:
        'Coverage reads the beneficiary grant anchors, including private plan identities.',
    [`${SERVICES}billing/grant/permanent-grant-live-plan.ts#readLivePermanentGrantPlan`]:
        'Reads the beneficiary and vertical grant anchor, not offers.',
    [`${SERVICES}billing/insights/list-charges.service.ts#joined`]:
        'Staff charge list: the anchored plan name of each charged subscription, never an offer catalog.',
    [`${SERVICES}billing/insights/read-money-subscriptions.ts#readMoneySubscriptions`]:
        'Staff business numbers: the anchored plan of each existing subscription, never an offer catalog.',
    [`${SERVICES}billing/payment/receipt-snapshot.ts#readPlanAt`]:
        'Reads an anchored billing-option/version pair for a receipt snapshot.',
    [`${SERVICES}billing/promo/promo-ending-notice.ts#applyPromoEndingNotice`]:
        'Reads one redemption and its subscription anchor for a notice.',
    [`${SERVICES}billing/subscription/access-ending-notice.ts#sendAccessEndingNotices`]:
        'Internal sweep of cancellation-scheduled subscriptions and their anchored plans.',
    [`${SERVICES}billing/subscription/admin-subscription-detail.service.ts#getAdminSubscriptionDetail`]:
        'Authorized subscription detail by subscription ID must retain its plan.',
    [`${SERVICES}billing/subscription/admin-subscription-list.service.ts#listAdminSubscriptions`]:
        'Authorized subscription inventory, not an offer catalog; preserves anchored plans.',
    [`${SERVICES}billing/subscription/declined-signup-notices.ts#readOwnPrincipalCandidates`]:
        'Reads the user principal subscriptions for signup notices.',
    [`${SERVICES}billing/subscription/grace-notice-scheduled-change.ts#readGraceNoticeScheduledChange`]:
        'Reads one subscription scheduled change and its target identity.',
    [`${SERVICES}billing/subscription/read-open-successors.ts#readOpenSuccessors`]:
        'Reads the open plan-change checkouts of given subscriptions, never an offer catalog.',
    [`${SERVICES}billing/subscription/read-own-ended-subscriptions.ts#readOwnEndedSubscriptions`]:
        'Reads the user ended subscriptions; agreement children, the only private ones, are excluded.',
    [`${SERVICES}billing/subscription/read-own-plan-state.ts#readOwnSubscriptions`]:
        'Reads only the user subscriptions and their existing billing anchors.',
    [`${SERVICES}billing/subscription/read-scheduled-changes.ts#readScheduledChanges`]:
        'Reads the queued change of given subscriptions through its billing option, public only.',
    [`${SERVICES}billing/subscription/renewal-notice.ts#applyRenewalNotice`]:
        'Reads one subscription by ID for its renewal notice.',
    [`${SERVICES}billing/subscription/request-plan-change-support.ts#readPlanChangeTarget`]:
        'Reads a billing option by ID; extras 072 enforces PUBLIC on insert and repoint.',
    [`${SERVICES}billing/subscription/signup-confirmed-notice.ts#enqueueSignupConfirmedNotice`]:
        'Reads one subscription by ID for its signup notice.',
    [`${SERVICES}billing/subscription/start-subscription.service.ts#readBillingChoice`]:
        'Reads a billing option by ID; extras 072 enforces PUBLIC on insert and repoint.',
    [`${SERVICES}integration/translators/integration-billing-read-port.ts#readPlanOption`]:
        'Reads one captured billing-option/version pair, not public catalog membership.',
    'apps/api/src/routes/billing-subscription/before-cancel-notice.ts#readScheduledCancellationFacts':
        'Reads an existing subscription cancellation by subscription ID.',
    'apps/api/src/routes/billing-subscription/read-own-manual-installments.ts#readOwnManualInstallments':
        'Reads the authenticated user installments and their subscription anchors.',
    'apps/api/src/routes/billing-subscription/read-subscription.ts#readSubscription':
        'Reads an existing subscription by ID.',
    'apps/api/src/routes/user/protected/stats-plan-summary.ts#readAccountPlanSummary':
        'Reads the authenticated user live subscriptions for their account summary.',
    'apps/api/src/services/listing-notices/listing-notices.service.ts#readOwnTrialPlan':
        'Reads the user and vertical trial anchor for a notice.',
    'apps/api/src/services/partner-billing-setup/partner-billing-setup.service.ts#lockPartnerAndChoice':
        'Locks a chosen billing option by ID; extras 072 prevents private options.',
    'apps/api/src/services/payment-receipt/receipt-details-read.ts#readSubscriptionFacts':
        'Reads an existing receipt subscription by ID.',
    'apps/api/src/services/payment-receipt/receipt-read.ts#readRows':
        'Reads receipts owned by the authenticated user through their subscription anchors.',
    'apps/api/src/utils/reconciliation-summary/reconciliation-subjects-reader.ts#readReconciliationSubjects':
        'Reads explicit subscription IDs from reconciliation subjects, not catalog offers.',
    ...Object.fromEntries(
        ['findSubscriptions', 'findPayments', 'findManualPayments', 'findRefunds'].map((name) => [
            `packages/db/src/models/entity-ref/entity-ref.model.ts#${name}`,
            'Staff naming by the ids of existing billing records (HOS-4583): the anchored plan of each, private ones included, never an offer catalog. Callers own authorization.'
        ])
    ),
    [`${MODEL}#findCurrentPlanVersion`]:
        'Coverage follows the current version of a specific plan, including PRIVATE plans.',
    [`${MODEL}#findAgreementSelectableVersions`]:
        'Agreement selector deliberately lists PRIVATE current sellable versions for all customers.',
    'packages/db/src/models/agreement/agreement.model.ts#findVersionWithLines':
        'Reads the lines of one agreement version by ID; fk_agreement_line_version_visibility makes every line PRIVATE. Callers own authorization.',
    'packages/db/src/models/agreement/agreement-own.reads.ts#readOwnAgreementRows':
        'Reads the lines of the agreements of one customer by version ID, for the My account card of that customer. Those lines anchor PRIVATE plans by fk_agreement_line_version_visibility; no offer is listed.',
    'packages/db/src/models/agreement/agreement-sweep.reads.ts#findDuplicatedTouristVipPrincipals':
        'Consistency check (e) detects a duplicated Tourist VIP by the anchored plan version of a live non-agreement PRINCIPAL; it never lists offers.',
    [`${SERVICES}billing/agreement/assert-agreement-children-can-return.ts#findOwnVipInheritingSubscription`]:
        'Reads one customer live subscription outside any agreement by its anchored plan version; returns only its id, never an offer.',
    [`${SERVICES}billing/agreement/resolve-authorization-terms.ts#resolveAuthorizationTerms`]:
        'Resolves one subscription by ID and its anchored billing-option/version pair, not catalog offers. Agreement terms are version-bound; agreement line plans are PRIVATE by fk_agreement_line_version_visibility. Callers own authorization.',
    [`${SERVICES}billing/agreement/validate-agreement-terms.ts#findOutsideVipPrincipal`]:
        'Reads the customer live PRINCIPAL titles to decide AGREEMENT_TOURIST_VIP_REDUNDANT, not a catalog listing. Extras 072 and 075 forbid a non-agreement PRINCIPAL from anchoring a PRIVATE plan version.',
    'apps/api/src/routes/owner-promotion/tourist-promotion-access.ts#readFloorPlanLimit':
        'Reads role=floor. ck_plan_private_has_no_role excludes private plans.',
    'apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts#readSellablePlanCatalog':
        'Floor lookup requires role=floor; sellable plans come from the filtered model.',
    'apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts#readCurrentTrialPlanDays':
        'Trial role is unavailable to PRIVATE plans by ck_plan_private_has_no_role.',
    'apps/api/src/services/partner-billing-setup/partner-billing-setup.service.ts#previewPartnerBillingSetup':
        'Starts from billing_option and model-filtered IDs; private options are rejected by extras 072.',
    'apps/api/src/utils/listing-access/bootstrap-coverage-reader.ts#findCurrentVersionByRole':
        'Role lookup for bootstrap coverage; private plans cannot carry a role.',
    'apps/api/src/utils/trial/trial-machine-ports.ts#findTrialPlan':
        'Trial role lookup; private plans cannot carry a role.',
    ...Object.fromEntries(
        [
            '0133-hos-2037-video-link-all-plans.ts',
            '0156-hos-2077-ai-chat-venue-experience-basic-pro.ts',
            '0188-hos-2398-drop-tourist-keys-from-owner-plans.ts',
            '0205-hos-2709-tourist-vip-drop-whatsapp-perk.ts',
            '0214-hos-2961-free-tourist-compare.ts',
            '0225-hos-2730-ai-chat-quota-venue-experience.ts',
            '0242-hos-2943-featured-listing-premium-only.ts',
            '0243-hos-2706-solo-vip-premium-only.ts'
        ].map((file) => [
            `packages/seed/src/data-migrations/${file}#up`,
            'Historical migration targets fixed PUBLIC catalog slugs, then reads their current version by plan ID; not a sellable listing.'
        ])
    ),
    [`${SERVICES}plan-catalog/private-plan.reader.ts#readPrivatePlans`]:
        'Action 28 editor list, permission checked first; selects PRIVATE plans only.',
    [`${SERVICES}plan-catalog/private-plan.reader.ts#readPrivatePlanOptions`]:
        'Action 28 editor options, permission checked first; private plans can be a base.',
    [`${SERVICES}plan-catalog/private-plan.service.ts#publishPrivatePlanVersion`]:
        'Action 28 writer reads its base version, public or private; returns only ids.',
    [`${SERVICES}plan-catalog/plan-publication.confirmation.ts#hasPrivatePlans`]:
        'Action 18 confirmation asks whether any PRIVATE plan is based on the plan; returns a boolean, and its callers check the permission first.',
    [`${SERVICES}plan-catalog/propagate-additions-to-private-plans.ts#lockPlans`]:
        'Locks the PRIVATE plans based on the public plans of a launch (HOS-3494); internal write path, returns only ids.',
    [`${SERVICES}plan-catalog/propagate-additions-to-private-plans.ts#previewAdditionsToPrivatePlans`]:
        'Action 18 confirmation names the PRIVATE plans a publication reaches (HOS-3492); its callers check the permission first.',
    [`${SERVICES}plan-catalog/agreement-additions-notice.ts#enqueueAgreementAdditionsNotices`]:
        'Names the additions of the PRIVATE plans an agreement already anchors for its customer notice (HOS-3497); no offer is listed.'
};

function nameOf(node: ts.Node): string | undefined {
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name)
        return node.name.getText();
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
        if (ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent))
            return node.parent.name.getText();
    }
    return undefined;
}

function owner(node: ts.Node): string {
    for (let parent = node.parent; parent; parent = parent.parent) {
        const name = nameOf(parent);
        if (name) return name;
    }
    return '<module>';
}

function member(node: ts.Node): node is ts.PropertyAccessExpression | ts.ElementAccessExpression {
    return ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
}

function accessPath(node: ts.Node | undefined): string {
    if (!node) return '';
    if (ts.isIdentifier(node)) return node.text;
    if (ts.isPropertyAccessExpression(node))
        return `${accessPath(node.expression)}.${node.name.text}`;
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
        return `${accessPath(node.expression)}.${node.argumentExpression.text}`;
    }
    return '';
}

function called(node: ts.CallExpression): string {
    return accessPath(node.expression).split('.').at(-1) ?? '';
}

function catalogTable(node: ts.Node | undefined): boolean {
    return /(?:^|\.)(?:plans|planVersions)$/.test(accessPath(node));
}

/** True when the operand is a column of a catalog table or of a table used by the same query. */
function columnOperand(node: ts.Node | undefined, joined: readonly string[]): boolean {
    const table = accessPath(node).split('.').slice(0, -1).join('.');
    return /(?:^|\.)(?:plans|planVersions)$/.test(table) || joined.includes(table);
}

function constrained(
    node: ts.Node | undefined,
    kind: 'public' | 'identity',
    joined: readonly string[] = []
): boolean {
    if (!node || !ts.isCallExpression(node)) return false;
    if (called(node) === 'and') return node.arguments.some((arg) => constrained(arg, kind, joined));
    const [column, value] = node.arguments;
    // Comparing two columns correlates rows; it does not bound the read to given ids.
    if (kind === 'identity')
        return (
            ['eq', 'inArray'].includes(called(node)) &&
            /(?:plans|planVersions)\.(?:id|planId)$/.test(accessPath(column)) &&
            !columnOperand(value, joined)
        );
    return (
        called(node) === 'eq' &&
        /(?:plans|planVersions)\.visibility$/.test(accessPath(column)) &&
        value !== undefined &&
        ts.isStringLiteral(value) &&
        value.text === 'PUBLIC'
    );
}

/** Analyze one production module, including the mandatory named reader/refusal contracts. */
export function scanPrivatePlanSource(input: {
    readonly path: string;
    readonly source: string;
    readonly inventory?: Readonly<Record<string, string>>;
}): string[] {
    const file = ts.createSourceFile(input.path, input.source, ts.ScriptTarget.Latest, true);
    const inventory = input.inventory ?? PRIVATE_READER_INVENTORY;
    const violations: string[] = [];
    const functions = new Map<string, ts.Node>();
    const publicReaders = PUBLIC_READERS[input.path] ?? [];
    function visit(node: ts.Node): void {
        const name = nameOf(node);
        if (name) functions.set(name, node);
        if (
            ts.isCallExpression(node) &&
            !(member(node.parent) && node.parent.expression === node)
        ) {
            const chain: ts.CallExpression[] = [];
            let part: ts.Expression = node;
            while (ts.isCallExpression(part) && member(part.expression)) {
                chain.push(part);
                part = part.expression.expression;
            }
            const sources = chain
                .filter((call) =>
                    [
                        'from',
                        'innerJoin',
                        'leftJoin',
                        'rightJoin',
                        'fullJoin',
                        '$count',
                        'count'
                    ].includes(called(call))
                )
                .map((call) => call.arguments[0]);
            const tables = sources.filter(catalogTable);
            const relational = chain.find((call) =>
                /\.query\.(?:plans|planVersions)\.find(?:Many|First)$/.test(
                    accessPath(call.expression)
                )
            );
            const options = relational?.arguments[0];
            const relationalWhere =
                options && ts.isObjectLiteralExpression(options)
                    ? options.properties.find(
                          (property) =>
                              ts.isPropertyAssignment(property) &&
                              property.name.getText().replace(/['"]/g, '') === 'where'
                      )
                    : undefined;
            const predicate =
                chain.find((call) => called(call) === 'where')?.arguments[0] ??
                chain.find((call) => ['$count', 'count'].includes(called(call)))?.arguments[1] ??
                (relationalWhere && ts.isPropertyAssignment(relationalWhere)
                    ? relationalWhere.initializer
                    : undefined);
            const reader = owner(node);
            const listing =
                (tables.length > 0 || relational !== undefined) &&
                chain.some((call) =>
                    [
                        'select',
                        'selectDistinct',
                        'selectDistinctOn',
                        '$count',
                        'count',
                        'findMany',
                        'findFirst'
                    ].includes(called(call))
                );
            // Only INNER JOIN predicates restrict all surviving rows. An outer join's ON
            // must not excuse a PRIVATE row retained by its preserved side.
            const publicFilter =
                constrained(predicate, 'public') ||
                chain.some(
                    (call) =>
                        called(call) === 'innerJoin' && constrained(call.arguments[1], 'public')
                );
            const identityRead =
                !publicReaders.includes(reader) &&
                constrained(predicate, 'identity', sources.map(accessPath).filter(Boolean));
            if (
                listing &&
                !publicFilter &&
                !identityRead &&
                !inventory[`${input.path}#${reader}`]
            ) {
                violations.push(
                    `${input.path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${reader} lists plans without PUBLIC visibility`
                );
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(file);
    for (const entry of Object.keys(inventory)) {
        if (!entry.startsWith(`${input.path}#`)) continue;
        const name = entry.slice(input.path.length + 1);
        if (!functions.has(name))
            violations.push(`${input.path}: inventoried reader ${name} is missing`);
    }
    for (const name of publicReaders)
        if (!functions.has(name))
            violations.push(`${input.path}: required public reader ${name} is missing`);
    for (const name of PRIVATE_REFUSALS[input.path] ?? []) {
        const body = functions.get(name);
        let refusal = false;
        function check(node: ts.Node): void {
            if (
                ts.isIfStatement(node) &&
                /\.visibility\s*===\s*['"]PRIVATE['"]/.test(node.expression.getText()) &&
                /throw\b[\s\S]*['"]PRIVATE_PLAN_VERSION_NOT_ALLOWED['"]/.test(
                    node.thenStatement.getText()
                )
            )
                refusal = true;
            ts.forEachChild(node, check);
        }
        if (body) check(body);
        if (!refusal)
            violations.push(
                `${input.path}: ${name} lacks PRIVATE_PLAN_VERSION_NOT_ALLOWED refusal`
            );
    }
    return violations;
}

function walk(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return walk(path);
        return /\.(?:ts|tsx)$/.test(entry.name) && !/\.(?:test|d)\.ts$/.test(entry.name)
            ? [path]
            : [];
    });
}

/** Walk all package sources and API sources; missing required modules fail closed. */
export function checkPrivatePlansNeverPublic(root: string): string[] {
    const roots = readdirSync(join(root, 'packages'), { withFileTypes: true })
        .filter(
            (entry) => entry.isDirectory() && existsSync(join(root, 'packages', entry.name, 'src'))
        )
        .map((entry) => join(root, 'packages', entry.name, 'src'));
    roots.push(join(root, 'apps/api/src'));
    const violations = roots.flatMap(walk).flatMap((path) =>
        scanPrivatePlanSource({
            path: relative(root, path),
            source: readFileSync(path, 'utf8')
        })
    );
    for (const path of new Set([
        ...Object.keys(PUBLIC_READERS),
        ...Object.keys(PRIVATE_REFUSALS)
    ])) {
        if (!existsSync(join(root, path))) violations.push(`${path}: required module is missing`);
    }
    return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
    const violations = checkPrivatePlansNeverPublic(process.cwd());
    for (const violation of violations) console.error(violation);
    if (violations.length) process.exitCode = 1;
    else console.info('Private plans never public: PASS');
}
