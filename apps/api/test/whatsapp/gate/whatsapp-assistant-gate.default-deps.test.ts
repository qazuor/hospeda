import { beforeEach, describe, expect, it, vi } from 'vitest';

const { effectiveSet, trials, countByKindInRange, mockEnv } = vi.hoisted(() => ({
    effectiveSet: vi.fn(),
    trials: { findTrial: vi.fn() },
    countByKindInRange: vi.fn(),
    mockEnv: {
        HOSPEDA_SITE_URL: 'https://hospeda.test/',
        HOSPEDA_WHATSAPP_PILOT_USER_IDS: undefined as readonly string[] | undefined
    }
}));

vi.mock('../../../src/utils/env', () => ({ env: mockEnv }));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet, trials })
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    whatsappOutboundMessageModel: { countByKindInRange }
}));

import { whatsappQuotaConsumptionModel } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import {
    createDefaultWhatsAppGateDeps,
    createDefaultWhatsAppQuotaDeps
} from '../../../src/whatsapp/gate/whatsapp-assistant-gate';
import { PANEL_PATH } from '../../../src/whatsapp/linking/linking-port';

describe('createDefaultWhatsAppGateDeps', () => {
    beforeEach(() => {
        mockEnv.HOSPEDA_WHATSAPP_PILOT_USER_IDS = undefined;
    });

    it('wires the real effective-set port, the trial reader, the consumption model and the outbound model', () => {
        // Act
        const deps = createDefaultWhatsAppGateDeps();

        // Assert
        expect(deps.effectiveSet).toBe(effectiveSet);
        expect(deps.trials).toBe(trials);
        expect(deps.consumption).toBe(whatsappQuotaConsumptionModel);
        expect(deps.outbound.countByKindInRange).toBe(countByKindInRange);
    });

    it('builds the plans and panel links from the site URL', () => {
        // Act
        const deps = createDefaultWhatsAppGateDeps();

        // Assert
        expect(deps.plansUrl()).toBe('https://hospeda.test/es/planes/anfitriones/');
        expect(deps.plansUrl({ vertical: VerticalEnum.VENUE })).toBe(
            'https://hospeda.test/es/planes/comer-y-salir/'
        );
        expect(deps.panelUrl()).toBe(`https://hospeda.test${PANEL_PATH}`);
    });

    it('reads the pilot allowlist from the env on every call', () => {
        // Arrange
        const deps = createDefaultWhatsAppGateDeps();
        mockEnv.HOSPEDA_WHATSAPP_PILOT_USER_IDS = ['11111111-1111-4111-8111-111111111111'];

        // Assert
        expect(deps.pilotUserIds()).toEqual(['11111111-1111-4111-8111-111111111111']);
    });
});

describe('createDefaultWhatsAppQuotaDeps', () => {
    it('wires the same real ports as the gate', () => {
        // Act
        const quotaDeps = createDefaultWhatsAppQuotaDeps();
        const gateDeps = createDefaultWhatsAppGateDeps();

        // Assert
        expect(quotaDeps.effectiveSet).toBe(effectiveSet);
        expect(quotaDeps.consumption).toBe(whatsappQuotaConsumptionModel);
        expect(gateDeps.effectiveSet).toBe(quotaDeps.effectiveSet);
        expect(gateDeps.trials).toBe(quotaDeps.trials);
        expect(gateDeps.consumption).toBe(quotaDeps.consumption);
    });
});
