/** Fixtures of the acts that end an agreement (HOS-3566, HOS-3573, HOS-3570, HOS-3576, HOS-3567). */

import { and, domainEvent, emailOutbox, eq, users } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect } from 'vitest';
import type { AddonOrphanhoodPorts } from '../../../../src/services/billing/addon/addon-orphanhood-ports.js';
import type { ComplementPolicyPorts } from '../../../../src/services/billing/subscription/complement-ports.js';
import type { Actor } from '../../../../src/types/index.js';
import { getServiceTestDb } from '../helpers.js';
import {
    agreementState,
    linkedAgreement,
    recordingPorts,
    threeLines
} from './agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './outbox-before-cancel-notice.js';

const unexpected = async (): Promise<never> => {
    throw new Error('An agreement has no add-ons');
};
/** Fail the act if it ever asks for the add-ons of a payer. */
const complements: ComplementPolicyPorts = { addonPolicy: unexpected, listing: unexpected };
const orphanhood = new Proxy({} as AddonOrphanhoodPorts, {
    get(_target, property) {
        if (property === 'listing') return unexpected;
        throw new Error('An agreement has no add-ons');
    }
});

/** The add-on ports of every ending act: an agreement must never reach them. */
export const noAddonPorts = { complements, orphanhood };

/** The customer cancelling their own agreement. */
export const ownerActor = (userId: string): Actor => ({
    id: userId,
    roles: [],
    permissions: [PermissionEnum.BILLING_CANCEL_SUBSCRIPTION]
});

/** A committed staff member with action 8's permission and the one an agreement also needs. */
export async function staffActor(): Promise<Actor> {
    const id = crypto.randomUUID();
    await getServiceTestDb()
        .insert(users)
        .values({ id, slug: id, email: `${id}@example.test` });
    return {
        id,
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [
            PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
            PermissionEnum.BILLING_MANAGE_AGREEMENTS
        ]
    };
}

/** A committed agreement of three lines with every port an ending act needs. */
export async function endableAgreement(
    input: Parameters<typeof linkedAgreement>[0] & { readonly delivered?: boolean } = {}
) {
    const { delivered = true, ...seed } = input;
    const f = await linkedAgreement({ lines: threeLines, ...seed });
    const recording = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: delivered })
    });
    return {
        f,
        facts: recording.facts,
        coverage: recording.coverage,
        ports: { ...recording.ports, ...noAddonPorts }
    };
}

/** Payer, children (by id), version and agreement, in one comparable line. */
export async function statusesOf(input: Parameters<typeof agreementState>[0]) {
    const state = await agreementState(input);
    return [
        state.payer.status,
        ...state.children.map((child) => child.status),
        state.version,
        state.agreement
    ];
}
export const SCHEDULED = [
    ...Array.from({ length: 4 }, () => 'CANCEL_SCHEDULED'),
    'ACTIVE',
    'ACTIVE'
];
export const ENDED = [...Array.from({ length: 4 }, () => 'CANCELLED'), 'ENDED', 'ENDED'];
export const lineVerticals = ['accommodation', 'partner', 'venue'];

/** The recorded decisions of a transition over one payer. */
export async function decisionsOf(input: { readonly payerId: string; readonly reason: string }) {
    return getServiceTestDb()
        .select()
        .from(domainEvent)
        .where(and(eq(domainEvent.entityId, input.payerId), eq(domainEvent.reason, input.reason)));
}

/** The mails of one template queued to a customer. */
export async function mailsOf(input: { readonly userId: string; readonly template: string }) {
    return getServiceTestDb()
        .select()
        .from(emailOutbox)
        .where(
            and(
                eq(emailOutbox.recipientUserId, input.userId),
                eq(emailOutbox.template, input.template)
            )
        );
}

/** The agreement subject every mail of these acts names. */
export const mailAgreement = {
    tradeName: 'Integration agreement',
    lines: expect.arrayContaining(
        lineVerticals.map((vertical) => expect.objectContaining({ vertical }))
    ),
    items: ['Integration benefit']
};
