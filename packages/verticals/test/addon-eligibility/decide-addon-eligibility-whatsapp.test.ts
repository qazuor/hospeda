/**
 * HOS-3253: the two WhatsApp assistant add-ons, judged by the same rule as the experience
 * departures pair. The enabler (`whatsapp-assistant-access`) grants the access key and 150
 * interactions; the pack (`extra-whatsapp-interactions-150`) only raises the monthly limit, so it
 * is sellable only where the vertical already has the access, from its plan or from the enabler.
 */
import { describe, expect, it } from 'vitest';
import { decideAddonEligibility } from '../../src/addon-eligibility/decide-addon-eligibility';

const ACCESS = 'whatsapp_assistant_access';
const LIMIT = 'max_whatsapp_interactions_per_month';

const decide = (args: {
    readonly vertical: string;
    readonly entitlementKeys: readonly string[];
    readonly limitKeys: readonly string[];
    readonly planOnly: ReadonlyMap<string, number>;
    readonly effective?: ReadonlyMap<string, number>;
}) =>
    decideAddonEligibility({
        vertical: args.vertical,
        entitlementKeys: args.entitlementKeys,
        limitKeys: args.limitKeys,
        planOnly: args.planOnly,
        effective: args.effective ?? args.planOnly,
        ownerBusinessLines: []
    });

describe('decideAddonEligibility: WhatsApp assistant add-ons (HOS-3253)', () => {
    describe.each(['accommodation', 'venue', 'experience'])('in %s', (vertical) => {
        describe('the enabler (access + 150 interactions)', () => {
            it('is eligible when the plan grants neither key (Basico/Pro)', () => {
                // Arrange
                const planOnly = new Map<string, number>();

                // Act
                const result = decide({
                    vertical,
                    entitlementKeys: [ACCESS],
                    limitKeys: [LIMIT],
                    planOnly
                });

                // Assert
                expect(result).toEqual({ eligible: true });
            });

            it('is ALREADY_GRANTED when the plan grants the access and interactions (Premium)', () => {
                // Arrange
                const planOnly = new Map([
                    [ACCESS, 1],
                    [LIMIT, 300]
                ]);

                // Act
                const result = decide({
                    vertical,
                    entitlementKeys: [ACCESS],
                    limitKeys: [LIMIT],
                    planOnly
                });

                // Assert
                expect(result).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
            });
        });

        describe('the +150 interactions pack', () => {
            it('has NO_BASE_CAPACITY without the assistant (no plan access, no enabler)', () => {
                // Arrange
                const planOnly = new Map<string, number>();

                // Act
                const result = decide({
                    vertical,
                    entitlementKeys: [],
                    limitKeys: [LIMIT],
                    planOnly
                });

                // Assert
                expect(result).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
            });

            it('has NO_BASE_CAPACITY with interactions but no access key', () => {
                // Arrange
                const planOnly = new Map([[LIMIT, 150]]);

                // Act
                const result = decide({
                    vertical,
                    entitlementKeys: [],
                    limitKeys: [LIMIT],
                    planOnly
                });

                // Assert
                expect(result).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
            });

            it('is eligible when the plan grants the assistant (Premium)', () => {
                // Arrange
                const planOnly = new Map([
                    [ACCESS, 1],
                    [LIMIT, 300]
                ]);

                // Act
                const result = decide({
                    vertical,
                    entitlementKeys: [],
                    limitKeys: [LIMIT],
                    planOnly
                });

                // Assert
                expect(result).toEqual({ eligible: true });
            });

            it('is eligible when the assistant comes from the enabler add-on only', () => {
                // Arrange: the plan grants nothing; the full effective set carries the enabler.
                const planOnly = new Map<string, number>();
                const effective = new Map([
                    [ACCESS, 1],
                    [LIMIT, 150]
                ]);

                // Act
                const result = decide({
                    vertical,
                    entitlementKeys: [],
                    limitKeys: [LIMIT],
                    planOnly,
                    effective
                });

                // Assert
                expect(result).toEqual({ eligible: true });
            });
        });
    });
});
