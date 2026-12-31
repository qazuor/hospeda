import { PermissionEnum as P } from '@repo/schemas';

interface Screen {
    /** What follows the subscription id, or `undefined` for the list. */
    readonly suffix?: string;
    readonly title: string;
    readonly permission: P;
    readonly query?: string;
    readonly search?: Readonly<Record<string, string>>;
    /** A control that only shows when the screen received the filter. */
    readonly filter?: string;
}

const screens: readonly Screen[] = [
    {
        title: 'admin-billing.subscriptionAdmin.title',
        permission: P.BILLING_SUBSCRIPTION_INSPECT,
        query: '?q=sample&status=PAUSED',
        search: { q: 'sample', status: 'PAUSED' },
        filter: 'input[value="sample"]'
    },
    {
        suffix: '',
        title: 'admin-billing.subscriptionAdmin.detailTitle',
        permission: P.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        suffix: 'cancellation',
        title: 'admin-billing.subscriptionCancellation.title',
        permission: P.BILLING_CANCEL_SUBSCRIPTION
    },
    {
        suffix: 'courtesy',
        title: 'admin-billing.temporaryCourtesy.title',
        permission: P.BILLING_GRANT_COMPLIMENTARY
    },
    {
        suffix: 'pause',
        title: 'admin-billing.subscriptionPause.title',
        permission: P.BILLING_PAUSE_SUBSCRIPTION
    },
    {
        suffix: 'plan-change',
        title: 'admin-billing.subscriptionPlanChange.title',
        permission: P.BILLING_CHANGE_SUBSCRIPTION_PLAN
    },
    {
        suffix: 'refunds',
        title: 'admin-billing.subscriptionRefunds.title',
        permission: P.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        suffix: 'revocation',
        title: 'admin-billing.subscriptionRevocation.title',
        permission: P.BILLING_CANCEL_SUBSCRIPTION
    }
];

/** The eight subscription screens moved to `/clientes/suscripciones` (HOS-4236). */
export const subscriptionCases = screens.map(({ suffix, permission, ...screen }) => {
    const address = suffix === undefined ? '' : `/example${suffix && `/${suffix}`}`;
    return {
        ...screen,
        sheet: 'F6.9b',
        sectionId: 'clientes',
        itemId: 'subscriptions',
        deniedPermissions: [permission],
        denied: '/auth/forbidden',
        // The old address is built from segments: a negative fixture, not a link.
        oldPath: `/${['billing', 'subscriptions'].join('/')}${address}`,
        path: `/clientes/suscripciones${address}`,
        routeId: `/_authed/clientes/suscripciones${
            suffix === undefined ? '/' : `/$subscriptionId/${suffix}`
        }`
    };
});
