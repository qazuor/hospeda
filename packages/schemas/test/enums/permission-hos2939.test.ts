import { describe, expect, it } from 'vitest';
import { PermissionCategoryEnum, PermissionEnum } from '../../src/enums/permission.enum.js';
import { PERMISSION_TO_CATEGORY } from '../../src/utils/permission-grouping.js';

describe('HOS-2939 WhatsApp link review permission', () => {
    it('D-4: has the agreed value and is defined exactly once', () => {
        // Arrange / Act
        const value = PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE;

        // Assert
        expect(value).toBe('whatsapp.linkReview.manage');
        expect(
            Object.values(PermissionEnum).filter(
                (permission) => permission === 'whatsapp.linkReview.manage'
            )
        ).toHaveLength(1);
    });

    it('is filed under SYSTEM on purpose (no WhatsApp category exists)', () => {
        expect(PERMISSION_TO_CATEGORY[PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE]).toBe(
            PermissionCategoryEnum.SYSTEM
        );
    });
});
