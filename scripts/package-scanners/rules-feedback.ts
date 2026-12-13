/**
 * @file rules-feedback.ts
 * @description The `@repo/feedback` app-integration checks of `check:package-scanners`
 * (HOS-2808 T-7.4), ported from `packages/feedback/test/integration/{admin,api,web}-integration.test.ts`.
 * They read the apps' sources and assert the package is wired. All checks are text
 * containment: they see a name, not that it is rendered or called. The two web blocks that
 * were `describe.skipIf`-disabled (the BaseLayout FAB, removed by SPEC-096, and the unused
 * FeedbackIslandWrapper) never ran in CI and are not ported.
 */

import { checkFile, type ScannerRule, type SourceTree } from './core.js';

const T = 'packages/feedback/test/integration';

/** `@repo/feedback` must be a `workspace:*` dependency of `app`. */
function dependsOnFeedback(args: { readonly tree: SourceTree; readonly app: string }): string[] {
    const file = `apps/${args.app}/package.json`;
    const pkg = JSON.parse(args.tree.read(file)) as { dependencies?: Record<string, string> };
    return pkg.dependencies?.['@repo/feedback'] === 'workspace:*'
        ? []
        : [`${file}: @repo/feedback must be a workspace:* dependency`];
}

/** Files that must exist. */
function mustExist(args: {
    readonly tree: SourceTree;
    readonly files: readonly string[];
}): string[] {
    return args.files
        .filter((file) => !args.tree.exists(file))
        .map((file) => `${file}: must exist`);
}

/**
 * Admin: the root layout mounts the headless feedback host (no visible FAB since SPEC-301
 * T-010) and wraps the outlet in a `FeedbackErrorBoundary` with `appSource="admin"`,
 * `feedbackPageUrl` and `apiUrl`, imported from `@repo/feedback` without `FeedbackFAB`.
 */
const adminIntegration: ScannerRule = {
    id: 'feedback-admin-integration',
    origin: `${T}/admin-integration.test.ts`,
    check: ({ tree }) => {
        const file = 'apps/admin/src/routes/__root.tsx';
        const source = tree.read(file);
        const importLine = source
            .split('\n')
            .find((line) => line.includes('@repo/feedback') && line.includes('import'));
        return [
            ...dependsOnFeedback({ tree, app: 'admin' }),
            ...checkFile({
                tree,
                file,
                present: [
                    'AdminFeedbackHeadlessHost',
                    'FeedbackErrorBoundary',
                    '<FeedbackErrorBoundary',
                    'appSource',
                    '"admin"',
                    'feedbackPageUrl',
                    'apiUrl'
                ],
                absent: ['<FeedbackFAB']
            }),
            ...(importLine === undefined
                ? [`${file}: no @repo/feedback import line`]
                : importLine.includes('FeedbackErrorBoundary') &&
                    !importLine.includes('FeedbackFAB')
                  ? []
                  : [
                        `${file}: the @repo/feedback import must bring FeedbackErrorBoundary and not FeedbackFAB`
                    ])
        ];
    }
};

/**
 * API: the feedback route group (`publicFeedbackRoutes`, wiring `submitFeedbackRoute`), the
 * Linear service (`export class LinearFeedbackService`, no default export, `LinearClient`
 * from `@linear/sdk`, config from `@repo/feedback`, `createIssue`, `uploadFile`,
 * `LinearIssueResult`, `CreateFeedbackIssueInput`) and the retry utility exist.
 */
const apiIntegration: ScannerRule = {
    id: 'feedback-api-integration',
    origin: `${T}/api-integration.test.ts`,
    check: ({ tree }) => {
        const api = 'apps/api/src';
        const service = `${api}/services/feedback/linear.service.ts`;
        return [
            ...dependsOnFeedback({ tree, app: 'api' }),
            ...mustExist({
                tree,
                files: [
                    `${api}/routes/feedback/index.ts`,
                    `${api}/routes/feedback/public/submit.ts`,
                    service,
                    `${api}/services/feedback/retry.ts`
                ]
            }),
            ...checkFile({
                tree,
                file: `${api}/routes/feedback/index.ts`,
                present: ['export', 'publicFeedbackRoutes']
            }),
            ...checkFile({
                tree,
                file: `${api}/routes/feedback/public/index.ts`,
                present: ['submitFeedbackRoute']
            }),
            ...checkFile({
                tree,
                file: service,
                present: [
                    'export class LinearFeedbackService',
                    '@linear/sdk',
                    'LinearClient',
                    '@repo/feedback',
                    'createIssue',
                    'uploadFile',
                    'LinearIssueResult',
                    'CreateFeedbackIssueInput'
                ],
                absent: ['export default']
            })
        ];
    }
};

/**
 * Web: the crash-resistant standalone feedback page imports `FeedbackForm` from
 * `@repo/feedback`, hydrates it (`client:load` or `client:only`), passes `appSource` and is
 * `noindex`.
 */
const webIntegration: ScannerRule = {
    id: 'feedback-web-integration',
    origin: `${T}/web-integration.test.ts`,
    check: ({ tree }) => [
        ...dependsOnFeedback({ tree, app: 'web' }),
        ...checkFile({
            tree,
            file: 'apps/web/src/pages/[lang]/feedback/index.astro',
            present: [
                '@repo/feedback',
                'FeedbackForm',
                /client:(load|only)/,
                'appSource',
                'noindex'
            ]
        })
    ]
};

/** The feedback app-integration checks. */
export const FEEDBACK_RULES: readonly ScannerRule[] = [
    adminIntegration,
    apiIntegration,
    webIntegration
];
