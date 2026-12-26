/**
 * HOS-3528: public listing queries filter visibility; ID-taking acts refuse private versions.
 * Blind spots: raw SQL strings, table aliases passed through variables, dynamically composed
 * predicates and indirect helper calls. This syntax guard is complemented by real DB/API tests.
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
    [`${MODEL}#findCurrentPlanVersion`]:
        'Coverage follows the current version of a specific plan, including PRIVATE plans.',
    [`${MODEL}#findAgreementSelectableVersions`]:
        'Agreement selector deliberately lists PRIVATE current sellable versions for all customers.',
    'apps/api/src/routes/owner-promotion/tourist-promotion-access.ts#readFloorPlanLimit':
        'Reads role=floor. ck_plan_private_has_no_role excludes private plans.',
    'apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts#readSellablePlanCatalog':
        'Floor lookup requires role=floor; sellable plans come from the filtered model.',
    'apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts#readCurrentTrialPlanDays':
        'Trial role is unavailable to PRIVATE plans by ck_plan_private_has_no_role.',
    'apps/api/src/services/partner-billing-setup/partner-billing-setup.service.ts#previewPartnerBillingSetup':
        'Starts from billing_option and model-filtered IDs; private options are rejected by extras 070.',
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
    )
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

function called(node: ts.CallExpression): string {
    return ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : node.expression.getText();
}

function publicPredicate(node: ts.Node | undefined): boolean {
    if (!node || !ts.isCallExpression(node)) return false;
    if (called(node) === 'and') return node.arguments.some(publicPredicate);
    const [column, value] = node.arguments;
    return (
        called(node) === 'eq' &&
        column !== undefined &&
        /(?:plans|planVersions)\.visibility$/.test(column.getText()) &&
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
            !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node)
        ) {
            const chain: ts.CallExpression[] = [];
            let part: ts.Expression = node;
            while (ts.isCallExpression(part) && ts.isPropertyAccessExpression(part.expression)) {
                chain.push(part);
                part = part.expression.expression;
            }
            const tables = chain
                .filter((call) => ['from', 'innerJoin', 'leftJoin'].includes(called(call)))
                .map((call) => call.arguments[0]?.getText())
                .filter((table) => /(?:^|\.)(?:plans|planVersions)$/.test(table ?? ''));
            const predicate = chain.find((call) => called(call) === 'where')?.arguments[0];
            const reader = owner(node);
            const listing =
                tables.length > 0 &&
                chain.some((call) => called(call) === 'select') &&
                (publicReaders.includes(reader) ||
                    /(?:plans|planVersions)\.(?:vertical|current|sellable|rank)\b/.test(
                        predicate?.getText() ?? ''
                    ));
            if (listing && !publicPredicate(predicate) && !inventory[`${input.path}#${reader}`]) {
                violations.push(
                    `${input.path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${reader} lists plans without PUBLIC visibility`
                );
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(file);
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
