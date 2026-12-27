// TODO [36f9ceba-6e8b-4512-acbf-2a304b845cd6]: Implement tests for all permission check functions in feature.permissions.ts, covering all permission and error scenarios.

import type { Feature } from '@repo/schemas';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    checkCanAddFeatureToAccommodation,
    checkCanCountFeatures,
    checkCanCreateFeature,
    checkCanDeleteFeature,
    checkCanListFeatures,
    checkCanRemoveFeatureFromAccommodation,
    checkCanRestoreFeature,
    checkCanUpdateFeature,
    checkCanViewFeature
} from '../../../src/services/feature/feature.permissions';
import { createActor } from '../../factories/actorFactory';
import { FeatureFactoryBuilder } from '../../factories/featureFactory';

describe('feature.permissions', () => {
    const actorWithPerm = createActor({
        permissions: [PermissionEnum.ACCOMMODATION_FEATURES_EDIT]
    });
    const actorNoPerm = createActor({ permissions: [] });
    const dummyFeature: Feature = FeatureFactoryBuilder.create();
    const actorWithRestorePerm = createActor({
        permissions: [PermissionEnum.FEATURE_DELETE]
    });
    const actorWithUpdatePerm = createActor({
        permissions: [PermissionEnum.FEATURE_UPDATE]
    });

    function expectForbiddenError(err: unknown) {
        if (typeof err === 'object' && err !== null && 'code' in err) {
            expect((err as { code: unknown }).code).toBe(ServiceErrorCode.FORBIDDEN);
        } else {
            throw err;
        }
    }

    it('checkCanCreateFeature allows with permission', () => {
        expect(() => checkCanCreateFeature(actorWithPerm)).not.toThrow();
    });
    it('checkCanCreateFeature throws FORBIDDEN without permission', () => {
        try {
            checkCanCreateFeature(actorNoPerm);
            throw new Error('Should have thrown');
        } catch (err: unknown) {
            expectForbiddenError(err);
        }
    });

    it('checkCanUpdateFeature allows with permission', () => {
        expect(() => checkCanUpdateFeature(actorWithPerm, dummyFeature)).not.toThrow();
    });
    it('checkCanUpdateFeature throws FORBIDDEN without permission', () => {
        try {
            checkCanUpdateFeature(actorNoPerm, dummyFeature);
            throw new Error('Should have thrown');
        } catch (err: unknown) {
            expectForbiddenError(err);
        }
    });

    it('checkCanDeleteFeature allows with permission', () => {
        expect(() => checkCanDeleteFeature(actorWithPerm, dummyFeature)).not.toThrow();
    });
    it('checkCanDeleteFeature throws FORBIDDEN without permission', () => {
        try {
            checkCanDeleteFeature(actorNoPerm, dummyFeature);
            throw new Error('Should have thrown');
        } catch (err) {
            expectForbiddenError(err);
        }
    });

    it('checkCanRestoreFeature allows with FEATURE_DELETE, the permission the admin route asks (HOS-3812)', () => {
        expect(() => checkCanRestoreFeature(actorWithRestorePerm, dummyFeature)).not.toThrow();
    });
    it('checkCanRestoreFeature rejects an actor holding only FEATURE_UPDATE (HOS-3812)', () => {
        try {
            checkCanRestoreFeature(actorWithUpdatePerm, dummyFeature);
            throw new Error('Should have thrown');
        } catch (err) {
            expectForbiddenError(err);
        }
    });
    it('checkCanRestoreFeature throws FORBIDDEN without permission', () => {
        try {
            checkCanRestoreFeature(actorNoPerm, dummyFeature);
            throw new Error('Should have thrown');
        } catch (err) {
            expectForbiddenError(err);
        }
    });

    it('checkCanViewFeature always allows', () => {
        expect(() => checkCanViewFeature(actorWithPerm, dummyFeature)).not.toThrow();
        expect(() => checkCanViewFeature(actorNoPerm, dummyFeature)).not.toThrow();
    });

    it('checkCanListFeatures always allows', () => {
        expect(() => checkCanListFeatures(actorWithPerm)).not.toThrow();
        expect(() => checkCanListFeatures(actorNoPerm)).not.toThrow();
    });

    it('checkCanCountFeatures always allows', () => {
        expect(() => checkCanCountFeatures(actorWithPerm)).not.toThrow();
        expect(() => checkCanCountFeatures(actorNoPerm)).not.toThrow();
    });

    it('checkCanAddFeatureToAccommodation allows with permission', () => {
        expect(() => checkCanAddFeatureToAccommodation(actorWithPerm)).not.toThrow();
    });
    it('checkCanAddFeatureToAccommodation throws FORBIDDEN without permission', () => {
        try {
            checkCanAddFeatureToAccommodation(actorNoPerm);
            throw new Error('Should have thrown');
        } catch (err: unknown) {
            expectForbiddenError(err);
        }
    });

    it('checkCanRemoveFeatureFromAccommodation allows with permission', () => {
        expect(() => checkCanRemoveFeatureFromAccommodation(actorWithPerm)).not.toThrow();
    });
    it('checkCanRemoveFeatureFromAccommodation throws FORBIDDEN without permission', () => {
        try {
            checkCanRemoveFeatureFromAccommodation(actorNoPerm);
            throw new Error('Should have thrown');
        } catch (err: unknown) {
            expectForbiddenError(err);
        }
    });
});
