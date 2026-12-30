/**
 * The `feedback-widget` flag on POST /api/v1/public/feedback (HOS-3691, AC-F3-6.8).
 * The real flag service runs over a fake model, through the real app.
 */
import { clearFeatureFlagCache } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import { clearRateLimitStore } from '../../../src/middlewares/rate-limit.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { env } from '../../../src/utils/env.js';

const { model, createIssue, evaluateFlag } = vi.hoisted(() => ({
    model: { findAllForEvaluation: vi.fn() },
    createIssue: vi.fn(),
    evaluateFlag: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        FeatureFlagService: vi.fn().mockImplementation(function () {
            const service = new actual.FeatureFlagService(model as never);
            const evaluate = service.evaluateFlag.bind(service);
            service.evaluateFlag = (...args) => {
                evaluateFlag(...args);
                return evaluate(...args);
            };
            return service;
        })
    };
});

vi.mock('../../../src/services/feedback/linear.service.js', () => ({
    LinearFeedbackService: vi.fn().mockImplementation(function () {
        return { createIssue };
    })
}));

vi.mock('../../../src/utils/turnstile.js', () => ({
    getTurnstileSecret: () => 'test-secret',
    verifyCfTurnstileToken: async () => ({ success: true })
}));

const row = ({ isActive }: { readonly isActive: boolean }) => ({
    key: 'feedback-widget',
    enabled: true,
    isActive,
    forceOnUserIds: [],
    forceOffUserIds: [],
    enabledForRoles: []
});

const REPORT = {
    type: 'bug-js',
    title: 'Something is broken',
    description: 'The page crashes when I click the button after logging in.',
    reporterEmail: 'user@example.com',
    reporterName: 'Test User',
    environment: { timestamp: '2026-12-29T12:00:00.000Z', appSource: 'web' },
    cfTurnstileToken: 'token'
};

describe('POST /api/v1/public/feedback and the feedback-widget flag', () => {
    let app: AppOpenAPI;
    const enabledByEnv = env.HOSPEDA_FEEDBACK_ENABLED;

    const send = () => {
        const body = new FormData();
        body.append('data', JSON.stringify(REPORT));
        return app.request('/api/v1/public/feedback', {
            method: 'POST',
            body,
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });
    };

    const expectRefused = async (res: Response) => {
        expect(res.status).toBe(503);
        expect(await res.json()).toMatchObject({
            success: false,
            error: { code: 'SERVICE_UNAVAILABLE', message: 'Feedback disabled' }
        });
        expect(createIssue).not.toHaveBeenCalled();
    };

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(async () => {
        await clearRateLimitStore();
        clearFeatureFlagCache();
        evaluateFlag.mockReset();
        model.findAllForEvaluation.mockReset().mockResolvedValue([row({ isActive: true })]);
        createIssue.mockReset().mockResolvedValue({
            issueId: 'issue-1',
            issueUrl: 'https://linear.app/team/issue/ABC-1',
            issueIdentifier: 'ABC-1'
        });
    });

    afterEach(() => {
        env.HOSPEDA_FEEDBACK_ENABLED = enabledByEnv;
        vi.restoreAllMocks();
    });

    it('should accept a report while the flag is on, asking for nobody in particular', async () => {
        const res = await send();

        expect(res.status).toBe(200);
        expect(createIssue).toHaveBeenCalledOnce();
        expect(evaluateFlag.mock.calls).toEqual([['feedback-widget']]);
    });

    it('should refuse with 503 while the flag is cut, and accept again once reactivated', async () => {
        const start = Date.now();
        const now = vi.spyOn(Date, 'now').mockReturnValue(start);
        model.findAllForEvaluation.mockResolvedValue([row({ isActive: false })]);
        await expectRefused(await send());

        model.findAllForEvaluation.mockResolvedValue([row({ isActive: true })]);
        now.mockReturnValue(start + 60_001);

        expect((await send()).status).toBe(200);
        expect(createIssue).toHaveBeenCalledOnce();
    });

    it('should keep refusing when the database goes down after the cut', async () => {
        const start = Date.now();
        const now = vi.spyOn(Date, 'now').mockReturnValue(start);
        model.findAllForEvaluation.mockResolvedValue([row({ isActive: false })]);
        await expectRefused(await send());

        model.findAllForEvaluation.mockRejectedValue(new Error('connection refused'));
        now.mockReturnValue(start + 24 * 60 * 60_000);

        await expectRefused(await send());
        expect(model.findAllForEvaluation).toHaveBeenCalledTimes(2);
    });

    it('should let the env var win, without reading the flag', async () => {
        env.HOSPEDA_FEEDBACK_ENABLED = false;

        await expectRefused(await send());

        expect(evaluateFlag).not.toHaveBeenCalled();
        expect(model.findAllForEvaluation).not.toHaveBeenCalled();
    });
});
