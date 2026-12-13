/**
 * HOS-2971: the real welcome builder filters its capabilities by the tools the
 * agent gives the linked actor (permission-based, real tool registry), and
 * respects the pilot allowlist. Only the user lookup and the actor are fakes.
 */

import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import type { ActorSourceUser } from '../../../src/middlewares/actor';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import { createLinkWelcomeBuilder } from '../../../src/whatsapp/menu/link-welcome';

const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const INPUT = { userId: USER_ID, toE164: '+5493442123456', inboundId: 'in-1' } as const;

const actorWith = (permissions: readonly PermissionEnum[]): Actor =>
    ({ id: USER_ID, roles: ['HOST'], permissions, emailVerified: true }) as unknown as Actor;

const builder = (input: {
    readonly permissions: readonly PermissionEnum[];
    readonly pilotUserIds?: readonly string[];
    readonly user?: ActorSourceUser | null;
}) =>
    createLinkWelcomeBuilder({
        findUser: vi.fn(async () =>
            input.user === undefined ? ({ id: USER_ID } as ActorSourceUser) : input.user
        ),
        buildActor: vi.fn(async () => actorWith(input.permissions)),
        pilotUserIds: () => input.pilotUserIds
    });

describe('createLinkWelcomeBuilder', () => {
    it("lists an action only when the actor's tools include it", async () => {
        // Arrange
        const all = Object.values(PermissionEnum);
        const withoutInquiries = all.filter(
            (permission) =>
                permission !== PermissionEnum.CONVERSATION_VIEW_OWN &&
                permission !== PermissionEnum.CONVERSATION_REPLY_OWN
        );

        // Act
        const full = await builder({ permissions: all })(INPUT);
        const restricted = await builder({ permissions: withoutInquiries })(INPUT);

        // Assert
        expect(full).toContain('• Consultas: ver mis consultas, responder una consulta.');
        expect(restricted).not.toContain('Consultas:');
        expect(restricted).toContain('Hospedín');
        expect(restricted).toContain('«menu»');
    });

    it('drops a single action while keeping its category when a sibling stays', async () => {
        // Arrange
        const permissions = Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.CONVERSATION_REPLY_OWN
        );

        // Act
        const text = await builder({ permissions })(INPUT);

        // Assert
        expect(text).toContain('• Consultas: ver mis consultas.');
        expect(text).not.toContain('responder una consulta');
    });

    it('promises nothing to an account outside the pilot allowlist', async () => {
        // Act
        const text = await builder({
            permissions: Object.values(PermissionEnum),
            pilotUserIds: ['00000000-0000-4000-8000-000000000000']
        })(INPUT);

        // Assert
        expect(text).toBe(WHATSAPP_COPY.linkConfirmedOutsidePilot);
        expect(text).not.toContain('menu');
    });

    it('sends the plain confirmation when the account may no longer act', async () => {
        // Act
        const text = await builder({ permissions: [], user: null })(INPUT);

        // Assert
        expect(text).toBe(WHATSAPP_COPY.linkConfirmed);
    });
});
