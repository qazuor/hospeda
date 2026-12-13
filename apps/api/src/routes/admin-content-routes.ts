/**
 * Admin registration of the content routers whose writes change cached public
 * reads: events, posts (with their tags) and cross-entity comments.
 *
 * It is a function of its own so the cache-strategy router test mounts EXACTLY
 * what production mounts: moving or renaming one of these mounts here breaks
 * that test (HOS-2002).
 *
 * @module routes/admin-content-routes
 */
import type { AppOpenAPI } from '../types';
import { adminCommentRoutes } from './comment';
import { adminEventRoutes } from './event';
import { adminPostRoutes } from './post';
import { adminPostTagAssignmentRoutes, adminPostTagCrudRoutes } from './tag/post-tag/index.js';

/**
 * Mounts the admin events, posts, post-tag and comment routers.
 *
 * @param params.app - The application (or a router exposing `route`).
 */
export function mountAdminContentRoutes({ app }: { readonly app: AppOpenAPI }): void {
    app.route('/api/v1/admin/events', adminEventRoutes);

    // PostTag admin routes (SPEC-086 — public SEO taxonomy for blog posts)
    // IMPORTANT: more-specific prefix /posts/tags MUST be registered BEFORE /posts
    // to prevent Hono from matching GET /posts/tags as GET /posts/:id with id='tags'.
    app.route('/api/v1/admin/posts/tags', adminPostTagCrudRoutes);
    // Core post CRUD
    app.route('/api/v1/admin/posts', adminPostRoutes);
    // Assignment: POST /posts/:postId/tags, DELETE /posts/:postId/tags/:tagId
    app.route('/api/v1/admin/posts', adminPostTagAssignmentRoutes);

    // Cross-entity comments (POST + EVENT) — SPEC-165
    app.route('/api/v1/admin/comments', adminCommentRoutes);
}
