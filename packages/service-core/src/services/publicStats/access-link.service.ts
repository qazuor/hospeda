/**
 * @file access-link.service.ts
 * @description Personal access links of the public stats page (HOS-3217 F2, §6.12).
 *
 * Admin side (needs `ANALYTICS_TRACKING_MODE_MANAGE`): create (the token is in the
 * answer once and nowhere else), list, revoke. Public side: {@link
 * PublicStatsAccessLinkService.authorize} and {@link
 * PublicStatsAccessLinkService.openSession}, which answer one uniform
 * `NOT_FOUND` for an unknown, expired or revoked token: the hash is always
 * computed and exactly one read is always made, and the reason goes to the log,
 * never to the response. A token never goes through `runWithLoggingAndValidation`
 * (it logs its input) and is never logged.
 */

import { PublicStatsAccessLinkModel, type PublicStatsAccessLinkWithCreator } from '@repo/db';
import {
    DEFAULT_PUBLIC_STATS_ACCESS_EXPIRY_DAYS,
    PermissionEnum,
    PUBLIC_STATS_ACCESS_OPEN_DEBOUNCE_MINUTES,
    type PublicStatsAccessLink,
    type PublicStatsAccessLinkCreated,
    PublicStatsAccessLinkCreateSchema,
    type PublicStatsAccessLinkList,
    type PublicStatsAccessLinkStatus,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { generatePublicStatsAccessToken, hashPublicStatsAccessToken } from './access-link-token.js';

const MS_PER_DAY = 86_400_000;

/** The one message every token miss carries. Never says why. */
export const ACCESS_LINK_NOT_FOUND_MESSAGE = 'Not found';

/**
 * Lifecycle state of a link at an instant. Revocation wins over expiry.
 *
 * @param input.link - The stored link
 * @param input.now - The instant to judge at
 */
export function deriveAccessLinkStatus({
    link,
    now
}: {
    readonly link: { readonly revokedAt: Date | null; readonly expiresAt: Date };
    readonly now: Date;
}): PublicStatsAccessLinkStatus {
    if (link.revokedAt !== null) return 'revoked';
    return link.expiresAt.getTime() <= now.getTime() ? 'expired' : 'active';
}

function toDto({
    link,
    now
}: {
    readonly link: PublicStatsAccessLinkWithCreator;
    readonly now: Date;
}): PublicStatsAccessLink {
    return {
        id: link.id,
        label: link.label,
        tokenHint: link.tokenHint,
        createdBy: link.createdBy,
        createdByName: link.createdByName,
        createdAt: link.createdAt.toISOString(),
        expiresAt: link.expiresAt.toISOString(),
        revokedAt: link.revokedAt ? link.revokedAt.toISOString() : null,
        status: deriveAccessLinkStatus({ link, now }),
        firstOpenedAt: link.firstOpenedAt ? link.firstOpenedAt.toISOString() : null,
        lastOpenedAt: link.lastOpenedAt ? link.lastOpenedAt.toISOString() : null,
        openCount: link.openCount
    };
}

/** What a valid token authorizes. */
export interface AuthorizedAccessLink {
    /** Link id. */
    readonly id: string;
    /** Client label. */
    readonly label: string;
    /** Expiry instant. */
    readonly expiresAt: Date;
}

/**
 * Service of the personal access links.
 */
export class PublicStatsAccessLinkService extends BaseService {
    static readonly ENTITY_NAME = 'public_stats_access_link';

    private readonly links: PublicStatsAccessLinkModel;
    private readonly clock: () => Date;

    constructor(
        config: ServiceConfig,
        deps: {
            readonly links?: PublicStatsAccessLinkModel;
            /** Clock; injectable so tests do not depend on the system time. */
            readonly clock?: () => Date;
        } = {}
    ) {
        super(config, PublicStatsAccessLinkService.ENTITY_NAME);
        this.links = deps.links ?? new PublicStatsAccessLinkModel();
        this.clock = deps.clock ?? (() => new Date());
    }

    /**
     * Issues a link. The raw token is in the result and is never retrievable again.
     * Requires `ANALYTICS_TRACKING_MODE_MANAGE`.
     *
     * @param input.actor - Admin issuing it
     * @param input.label - Client or business
     * @param input.expiresInDays - 7, 30, 90 or 180 (default 30)
     */
    async create(
        input: { actor: Actor; label: string; expiresInDays?: number },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PublicStatsAccessLinkCreated>> {
        // The raw token must never be part of the callback's return value: the wrapper
        // logs that output. It is kept in this closure and attached once the wrapper
        // has resolved.
        let rawToken: string | undefined;
        const output = await this.runWithLoggingAndValidation({
            methodName: 'create',
            input,
            schema: PublicStatsAccessLinkCreateSchema,
            ctx,
            execute: async (data, actor) => {
                this.assertPermission(actor);
                const now = this.clock();
                const minted = generatePublicStatsAccessToken();
                const days = data.expiresInDays ?? DEFAULT_PUBLIC_STATS_ACCESS_EXPIRY_DAYS;
                const row = await this.links.insertLink({
                    values: {
                        tokenHash: minted.hash,
                        tokenHint: minted.hint,
                        label: data.label,
                        createdBy: actor.id,
                        createdAt: now,
                        expiresAt: new Date(now.getTime() + days * MS_PER_DAY)
                    }
                });
                rawToken = minted.token;
                return toDto({ link: { ...row, createdByName: null }, now });
            }
        });
        if (output.error) return { error: output.error };
        if (rawToken === undefined) {
            throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Access link was not issued');
        }
        return { data: { ...output.data, token: rawToken } };
    }

    /**
     * Lists the links, newest first, with their state and openings.
     * Requires `ANALYTICS_TRACKING_MODE_MANAGE`.
     */
    async list(
        input: { actor: Actor },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PublicStatsAccessLinkList>> {
        return this.runWithLoggingAndValidation({
            methodName: 'list',
            input,
            schema: z.object({}),
            ctx,
            execute: async (_data, actor) => {
                this.assertPermission(actor);
                const now = this.clock();
                const rows = await this.links.listWithCreator();
                return { items: rows.map((link) => toDto({ link, now })) };
            }
        });
    }

    /**
     * Revokes a link, effective at once. Idempotent. An unknown id is `NOT_FOUND`.
     * Requires `ANALYTICS_TRACKING_MODE_MANAGE`.
     *
     * @param input.id - Link id
     */
    async revoke(
        input: { actor: Actor; id: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PublicStatsAccessLink>> {
        return this.runWithLoggingAndValidation({
            methodName: 'revoke',
            input,
            schema: z.object({ id: z.string().uuid() }),
            ctx,
            execute: async (data, actor) => {
                this.assertPermission(actor);
                const now = this.clock();
                const revoked = await this.links.revoke({
                    id: data.id,
                    revokedBy: actor.id,
                    now
                });
                if (!revoked) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Access link not found');
                }
                const full = await this.links.findByIdWithCreator({ id: data.id });
                if (!full)
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Access link not found');
                return toDto({ link: full, now });
            }
        });
    }

    /**
     * Validates a raw token. An unknown, expired or revoked token throws the SAME
     * `NOT_FOUND`: the hash is always computed and one read is always made, and the
     * reason is only logged. No actor: the public endpoints call it.
     *
     * @param input.token - The raw token from the request body
     * @throws {ServiceError} `NOT_FOUND` for any token that does not open the stats
     */
    async authorize({ token }: { readonly token: string }): Promise<AuthorizedAccessLink> {
        const now = this.clock();
        const { hash } = hashPublicStatsAccessToken({ token });
        const link = await this.links.findByTokenHash({ tokenHash: hash });
        const status = link ? deriveAccessLinkStatus({ link, now }) : null;
        if (!link || status !== 'active') {
            this.logger.info(
                { reason: link ? status : 'unknown', linkId: link?.id },
                'Public stats access token refused'
            );
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, ACCESS_LINK_NOT_FOUND_MESSAGE);
        }
        return { id: link.id, label: link.label, expiresAt: link.expiresAt };
    }

    /**
     * Validates the token and counts the opening (at most one per 10 minutes).
     *
     * @param input.token - The raw token
     * @returns What the page needs: label and expiry
     * @throws {ServiceError} `NOT_FOUND` for any token that does not open the stats
     */
    async openSession({
        token
    }: {
        readonly token: string;
    }): Promise<{ readonly label: string; readonly expiresAt: Date }> {
        const authorized = await this.authorize({ token });
        await this.links.recordOpen({
            id: authorized.id,
            now: this.clock(),
            debounceMinutes: PUBLIC_STATS_ACCESS_OPEN_DEBOUNCE_MINUTES
        });
        return { label: authorized.label, expiresAt: authorized.expiresAt };
    }

    private assertPermission(actor: Actor): void {
        if (!actor.permissions.includes(PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                `Permission denied: ${PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE} required`
            );
        }
    }
}
