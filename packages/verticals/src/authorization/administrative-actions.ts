import { PermissionEnum } from '@repo/schemas';
import type { ListingOperation } from './listing-operation';

/**
 * The closed catalog of administrative actions: the 25 of NUCLEO/08 §3 and
 * V5.md §3.3, plus `ACC_27`, a third party's business-line change on somebody
 * else's listing (HOS-1875, DEC-FAC-034, owner decision of 2026-11-05), and
 * `ACC_28`, the commercial agreements action (HOS-2211, D46).
 */
export const ADMINISTRATIVE_ACTIONS = [
    'ACC_1',
    'ACC_2',
    'ACC_3',
    'ACC_4',
    'ACC_5',
    'ACC_6',
    'ACC_7',
    'ACC_8',
    'ACC_9',
    'ACC_10',
    'ACC_11',
    'ACC_12',
    'ACC_13',
    'ACC_14',
    'ACC_15',
    'ACC_17',
    'ACC_18',
    'ACC_19',
    'ACC_20',
    'ACC_21',
    'ACC_22',
    'ACC_23',
    'ACC_24',
    'ACC_25',
    'ACC_26',
    'ACC_27',
    'ACC_28'
] as const;

/** An action in the closed NUCLEO/08 §3 catalog, as required by V5.md §3.3. */
export type AdministrativeAction = (typeof ADMINISTRATIVE_ACTIONS)[number];

/**
 * Current route permissions and future owning pieces for NUCLEO/08 §3 and V5.md §3.3.
 * Each row is compared with the gate of the route that implements it in
 * `apps/api/test/routes/administrative-action-route-permissions.*.guard.test.ts` (HOS-1689).
 *
 * Consequence of `ACC_27` (HOS-1875): `VENUE_EDIT_ALL` is now an
 * administrative permission, so a system actor can never hold it
 * (`SYSTEM_ACTOR_FORBIDDEN_PERMISSION_SET` below). No seeded job declares it.
 */
export const ADMINISTRATIVE_ACTION_PERMISSIONS: Readonly<
    Record<
        AdministrativeAction,
        {
            readonly permissions: readonly PermissionEnum[];
            readonly pendingOwnPermission: string | null;
        }
    >
> = {
    ACC_1: {
        permissions: [PermissionEnum.BILLING_GRANT_COMPLIMENTARY],
        pendingOwnPermission: null
    },
    ACC_2: {
        permissions: [PermissionEnum.BILLING_GRANT_COMPLIMENTARY],
        pendingOwnPermission: null
    },
    ACC_3: {
        permissions: [PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT],
        pendingOwnPermission: null
    },
    ACC_4: {
        permissions: [PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID],
        pendingOwnPermission: null
    },
    ACC_5: {
        permissions: [PermissionEnum.PARTNER_RESOLVE_APPLICATION],
        pendingOwnPermission: null
    },
    ACC_6: { permissions: [PermissionEnum.PARTNER_CONFIGURE_BILLING], pendingOwnPermission: null },
    ACC_7: {
        permissions: [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK],
        pendingOwnPermission: null
    },
    ACC_8: {
        permissions: [PermissionEnum.BILLING_CANCEL_SUBSCRIPTION],
        pendingOwnPermission: null
    },
    ACC_9: { permissions: [PermissionEnum.BILLING_PAUSE_SUBSCRIPTION], pendingOwnPermission: null },
    ACC_10: {
        permissions: [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN],
        pendingOwnPermission: null
    },
    ACC_11: {
        permissions: [PermissionEnum.TRIAL_EXTEND],
        pendingOwnPermission: null
    },
    ACC_12: { permissions: [PermissionEnum.LISTING_MODERATE], pendingOwnPermission: null },
    ACC_13: { permissions: [PermissionEnum.BILLING_REFUND], pendingOwnPermission: null },
    ACC_14: { permissions: [PermissionEnum.BILLING_SETTLE_EXTERNAL], pendingOwnPermission: null },
    ACC_15: {
        permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT],
        pendingOwnPermission: null
    },
    ACC_17: { permissions: [PermissionEnum.BILLING_MIGRATE_PLAN], pendingOwnPermission: null },
    ACC_18: {
        permissions: [PermissionEnum.MAINTENANCE_MODE_WRITE],
        pendingOwnPermission: 'V2.3 (HOS-1436)'
    },
    ACC_19: {
        permissions: [PermissionEnum.BILLING_SET_CYCLE_PRICE],
        pendingOwnPermission: null
    },
    ACC_20: {
        permissions: [PermissionEnum.BILLING_PUBLISH_ADDON_VERSION],
        pendingOwnPermission: null
    },
    ACC_21: {
        permissions: [PermissionEnum.BILLING_MANAGE_PROMO_CODES],
        pendingOwnPermission: null
    },
    ACC_22: { permissions: [], pendingOwnPermission: 'V6.9 (HOS-1479)' },
    ACC_23: {
        permissions: [PermissionEnum.LISTING_PURGE_ON_REQUEST],
        pendingOwnPermission: null
    },
    ACC_24: {
        permissions: [PermissionEnum.USER_CLOSE_ON_REQUEST],
        pendingOwnPermission: null
    },
    ACC_25: {
        permissions: [PermissionEnum.PARTNER_EMPTY_PRESENCE],
        pendingOwnPermission: null
    },
    ACC_26: {
        permissions: [PermissionEnum.USER_MANAGE_SUPER_ADMIN_ROLE],
        pendingOwnPermission: null
    },
    // A third party changes the business lines of somebody else's listing
    // (HOS-1875, DEC-FAC-034): the same `venue.editAll` staff already holds.
    // Action 15 still rejects `businessLines`; this action writes nothing else.
    ACC_27: {
        permissions: [PermissionEnum.VENUE_EDIT_ALL],
        pendingOwnPermission: null
    },
    // Build and offer commercial agreements, private plans included
    // (HOS-2211, D46): a permission, never a role, and in no exclusive list.
    ACC_28: {
        permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
        pendingOwnPermission: null
    }
};

/** Union of current permissions guarding NUCLEO/08 §3 actions under V5.md §3.3. */
export const ADMINISTRATIVE_ACTION_PERMISSION_SET: ReadonlySet<PermissionEnum> = new Set(
    ADMINISTRATIVE_ACTIONS.flatMap(
        (action) => ADMINISTRATIVE_ACTION_PERMISSIONS[action].permissions
    )
);

/**
 * Permissions that guarded an administrative action before it got its own
 * permission, mapped to the action they used to guard. They are still granted
 * to staff roles, so they stay administrative: a system actor must keep being
 * refused them even though no action row lists them any more. Four actions
 * left entries here: action 23 moved to `LISTING_PURGE_ON_REQUEST` (V8a.2,
 * HOS-1493), action 24 moved to `USER_CLOSE_ON_REQUEST` (V8a.3, HOS-1494),
 * action 25 moved to `PARTNER_EMPTY_PRESENCE` (V8b.3, HOS-1498), and action 26
 * moved to `USER_MANAGE_SUPER_ADMIN_ROLE` (V5.6, HOS-1460); ADMIN
 * retains the old permission for managing roles other than SUPER_ADMIN.
 * An entry leaves this list only once no role is granted its permission.
 */
export const RETIRING_ADMINISTRATIVE_PERMISSIONS: readonly {
    readonly permission: PermissionEnum;
    readonly formerAction: AdministrativeAction;
}[] = [
    { permission: PermissionEnum.ACCOMMODATION_DELETE_ANY, formerAction: 'ACC_23' },
    { permission: PermissionEnum.ACCOMMODATION_HARD_DELETE, formerAction: 'ACC_23' },
    { permission: PermissionEnum.VENUE_DELETE, formerAction: 'ACC_23' },
    { permission: PermissionEnum.EXPERIENCE_DELETE, formerAction: 'ACC_23' },
    { permission: PermissionEnum.USER_DELETE, formerAction: 'ACC_24' },
    { permission: PermissionEnum.USER_HARD_DELETE, formerAction: 'ACC_24' },
    { permission: PermissionEnum.USER_UPDATE_ROLES, formerAction: 'ACC_26' },
    { permission: PermissionEnum.PARTNER_MANAGE, formerAction: 'ACC_25' }
];

/**
 * The permissions a system actor may never hold (V5.md §3.3, GUARD:G19): every
 * permission of an administrative action plus the retiring ones above.
 */
export const SYSTEM_ACTOR_FORBIDDEN_PERMISSION_SET: ReadonlySet<PermissionEnum> = new Set([
    ...ADMINISTRATIVE_ACTION_PERMISSION_SET,
    ...RETIRING_ADMINISTRATIVE_PERMISSIONS.map((entry) => entry.permission)
]);

/** The administrative actions that act on another owner's listing through the V5 chain (step 3). */
export type ListingAdministrativeAction = Extract<
    AdministrativeAction,
    'ACC_15' | 'ACC_23' | 'ACC_27'
>;

/**
 * The listing operations each listing administrative action admits in step 3:
 * action 15 edits content and takes a listing down (`UNPUBLISH`, HOS-2244: the
 * unpublish routes used to run as `EDIT`, so removing it would turn a
 * foreign-content editor's unpublish into FORBIDDEN) — including creating a
 * draft on behalf of its owner (H12). It admits neither `PUBLISH`, `REACTIVATE`
 * nor `DELETE`; action 23 purges at the owner's request and edits
 * nothing (AC:V8a:8, AC:V8a:9); action 27 changes the listing's business-line
 * classification and nothing else (HOS-1875, DEC-FAC-074). Any other operation
 * is FORBIDDEN.
 */
export const ADMINISTRATIVE_ACTION_LISTING_OPERATIONS: Readonly<
    Record<ListingAdministrativeAction, readonly ListingOperation[]>
> = {
    // Action 15 edits content, so it may read the content it edits (DEC-FAC-055, AC:3:7),
    // and unpublish it (HOS-2244); never PUBLISH, REACTIVATE or DELETE.
    ACC_15: ['EDIT', 'UNPUBLISH', 'CREATE', 'READ_OWN'],
    ACC_23: ['DELETE'],
    // Action 27 rewrites the classification and nothing else (HOS-1875).
    ACC_27: ['EDIT']
};

/**
 * The single derivation of step 3's `permitted` flag: whether the actor holds
 * one of the permissions of EXACTLY this administrative action
 * (`ADMINISTRATIVE_ACTION_PERMISSIONS[action].permissions`). Callers must use
 * this instead of reading a permission by hand, so the permission of one
 * action (e.g. action 15, edit) can never unlock another (e.g. action 23, purge).
 * An action with no permission yet is never permitted.
 */
export function isAdministrativeActionPermitted(args: {
    readonly action: AdministrativeAction;
    readonly actorPermissions: readonly PermissionEnum[] | undefined;
}): boolean {
    const granted = args.actorPermissions ?? [];
    return ADMINISTRATIVE_ACTION_PERMISSIONS[args.action].permissions.some((permission) =>
        granted.includes(permission)
    );
}
