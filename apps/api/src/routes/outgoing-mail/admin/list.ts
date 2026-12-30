import { findEmailCatalogEntry } from '@repo/notifications';
import {
    type OutgoingMail,
    OutgoingMailFilterSchema,
    OutgoingMailSchema,
    OutgoingMailTimelineItemSchema,
    PermissionEnum
} from '@repo/schemas';
import { getOutgoingMail, listOutgoingMail } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';

const mailResponse = OutgoingMailSchema.omit({ providerMessageId: true }).extend({
    createdAt: z.iso.datetime(),
    sentAt: z.iso.datetime().nullable(),
    deliveryAt: z.iso.datetime().nullable(),
    templateName: z.string()
});

/** Send path that prefixes the catalog key; app mail already stores the whole key. */
const CATALOG_PREFIX = { queue: 'outbox.', notification: 'notification.', app: '' } as const;

/** Readable template name, or the stored key when the catalog does not know it. */
function templateName({ source, templateId }: Pick<OutgoingMail, 'source' | 'templateId'>) {
    return (
        findEmailCatalogEntry({ key: `${CATALOG_PREFIX[source]}${templateId}` })?.name ?? templateId
    );
}

function serialize({ providerMessageId: _providerMessageId, ...mail }: OutgoingMail) {
    return mailResponse.parse({
        ...mail,
        templateName: templateName(mail),
        createdAt: mail.createdAt.toISOString(),
        sentAt: mail.sentAt?.toISOString() ?? null,
        deliveryAt: mail.deliveryAt?.toISOString() ?? null
    });
}

/** Searches outgoing mail, newest first. */
export const outgoingMailListRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List outgoing mail',
    description: 'Lists safe metadata about outgoing mail, newest first.',
    tags: ['Outgoing mail'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    rejectUnknownQuery: true,
    requestQuery: OutgoingMailFilterSchema.shape,
    responseSchema: mailResponse,
    handler: async (ctx, _params, _body, query) => {
        const filter = OutgoingMailFilterSchema.parse(query ?? {});
        const page = await listOutgoingMail({ actor: getActorFromContext(ctx), filter });
        return {
            items: page.items.map(serialize),
            pagination: getPaginationResponse(page.total, filter)
        };
    }
});

/** Reads safe mail metadata with its delivery timeline. */
export const outgoingMailDetailRoute = createAdminRoute({
    method: 'get',
    path: '/{id}',
    summary: 'Read outgoing mail',
    description: 'Returns safe metadata and chronological delivery history for one mail.',
    tags: ['Outgoing mail'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    rejectUnknownQuery: true,
    requestParams: { id: OutgoingMailSchema.shape.id },
    responseSchema: mailResponse.extend({
        timeline: z.array(OutgoingMailTimelineItemSchema.extend({ at: z.iso.datetime() }))
    }),
    handler: async (ctx, params) => {
        const { mail, timeline } = await getOutgoingMail({
            actor: getActorFromContext(ctx),
            id: OutgoingMailSchema.shape.id.parse(params.id)
        });
        return {
            ...serialize(mail),
            timeline: timeline.map(({ at, kind, detail }) => ({
                at: at.toISOString(),
                kind,
                detail
            }))
        };
    }
});
