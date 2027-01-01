/**
 * WhatsApp link reviews (HOS-2939): the queue of "this number is already linked"
 * requests, with revoke and reject.
 *
 * Route: /pendientes/vinculos-whatsapp
 * Guard: ACCESS_API_ADMIN + WHATSAPP_LINK_REVIEW_MANAGE
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { WhatsAppLinkReviewsPage } from '@/features/whatsapp-link-reviews/WhatsAppLinkReviewsPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/pendientes/vinculos-whatsapp/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE),
    component: WhatsAppLinkReviewsPage
});
