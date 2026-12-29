/**
 * Metrics routes
 * Endpoints for exposing application metrics
 */
import { createRoute } from '@hono/zod-openapi';
import {
    MetricsOperationResponseSchema,
    MetricsSuccessResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { adminMutationAudit } from '../../middlewares/admin-mutation-audit';
import { adminAuthMiddleware } from '../../middlewares/authorization';
import {
    getApiMetrics,
    getMetrics,
    getPrometheusMetrics,
    getSystemMetrics,
    resetMetrics
} from '../../middlewares/metrics';
import { createRouter } from '../../utils/create-app';
import { z } from '../../utils/zod';

// Get all metrics endpoint
const getMetricsRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Metrics'],
    summary: 'Get all application metrics',
    description: 'Returns comprehensive metrics about all API endpoints performance',
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: MetricsSuccessResponseSchema
                }
            },
            description: 'Metrics data retrieved successfully'
        }
    }
});

// Get Prometheus metrics endpoint
const getPrometheusMetricsRoute = createRoute({
    method: 'get',
    path: '/prometheus',
    tags: ['Metrics'],
    summary: 'Get metrics in Prometheus format',
    description: 'Returns metrics in Prometheus exposition format',
    responses: {
        200: {
            content: {
                'text/plain': {
                    schema: z.string()
                }
            },
            description: 'Prometheus metrics data'
        }
    }
});

// Get API metrics endpoint
const getApiMetricsRoute = createRoute({
    method: 'get',
    path: '/api',
    tags: ['Metrics'],
    summary: 'Get API endpoints metrics',
    description:
        'Returns metrics only for public/admin API endpoints (users, accommodations, etc.)',
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: MetricsSuccessResponseSchema
                }
            },
            description: 'API metrics data retrieved successfully'
        }
    }
});

// Get system metrics endpoint
const getSystemMetricsRoute = createRoute({
    method: 'get',
    path: '/system',
    tags: ['Metrics'],
    summary: 'Get system endpoints metrics',
    description: 'Returns metrics only for system endpoints (health, docs, metrics)',
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: MetricsSuccessResponseSchema
                }
            },
            description: 'System metrics data retrieved successfully'
        }
    }
});

// Reset metrics endpoint (for development/testing)
const resetMetricsRoute = createRoute({
    method: 'post',
    path: '/reset',
    tags: ['Metrics'],
    summary: 'Reset all metrics',
    description: 'Resets all collected metrics data (development only)',
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: MetricsOperationResponseSchema
                }
            },
            description: 'Metrics reset successfully'
        }
    }
});

// Create router
const router = createRouter();

// Enforce admin authentication on all metrics endpoints
router.use('*', adminAuthMiddleware());

// Enforce METRICS_RESET permission specifically on the reset endpoint
router.use('/reset', adminAuthMiddleware([PermissionEnum.METRICS_RESET]));

// Not built with createAdminRoute, so the audit register is mounted here (HOS-3790).
router.use('/reset', adminMutationAudit({ audit: { entity: 'metrics', action: 'reset' } }));

// Implement routes
router.openapi(getMetricsRoute, (c) => {
    const metrics = getMetrics();
    return c.json({
        success: true,
        data: metrics
    });
});

router.openapi(getPrometheusMetricsRoute, (c) => {
    const prometheusMetrics = getPrometheusMetrics();
    return c.text(prometheusMetrics, 200, {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8'
    });
});

router.openapi(getApiMetricsRoute, (c) => {
    const metrics = getApiMetrics();
    return c.json({
        success: true,
        data: metrics
    });
});

router.openapi(getSystemMetricsRoute, (c) => {
    const metrics = getSystemMetrics();
    return c.json({
        success: true,
        data: metrics
    });
});

router.openapi(resetMetricsRoute, (c) => {
    resetMetrics();
    return c.json({
        success: true,
        message: 'Metrics reset successfully'
    });
});

export { router as metricsRoutes };
