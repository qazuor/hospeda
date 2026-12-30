/**
 * @file block-mercadopago.setup.ts
 * @description Setup file of every vitest config of this app: no test reaches the
 * real Mercado Pago (see `block-mercadopago.ts`).
 */

import { afterAll, afterEach } from 'vitest';
import {
    assertNoBlockedMercadoPagoAttempts,
    installMercadoPagoBlock,
    revokeFileWideMercadoPagoAllowance
} from './block-mercadopago';

installMercadoPagoBlock();

afterEach(() => {
    assertNoBlockedMercadoPagoAttempts();
});

// Catches what was attempted after the last test, e.g. in an `afterAll`.
afterAll(() => {
    revokeFileWideMercadoPagoAllowance();
    assertNoBlockedMercadoPagoAttempts();
});
