/** The panel starts without any board configuration (HOS-4193, AC-F6-3.8). */

import { describe, expect, it } from 'vitest';
import { rawConfig } from '@/config/ia/index';
import { AdminIAConfigSchema } from '@/config/ia/schema';

describe('the configuration without boards', () => {
    it('validates, and neither the config nor a role names a board', () => {
        const config = AdminIAConfigSchema.parse(rawConfig);
        expect(config).not.toHaveProperty('dashboards');
        expect(rawConfig).not.toHaveProperty('dashboards');
        const roles = Object.values(rawConfig.roles);
        expect(roles.length).toBeGreaterThan(0);
        for (const role of roles) {
            expect(role.enabled).toBe(true);
            expect(role).not.toHaveProperty('dashboard');
        }
    });
});
