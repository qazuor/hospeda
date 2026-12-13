import { faker } from '@faker-js/faker';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
    DestinationCreateInputSchema,
    DestinationCreateOutputSchema,
    DestinationDeleteOutputSchema,
    DestinationRestoreOutputSchema,
    DestinationUpdateInputSchema,
    DestinationUpdateOutputSchema
} from '../../../src/entities/destination/destination.crud.schema.js';
import { createValidDestination } from '../../fixtures/destination.fixtures.js';

describe('Destination CRUD Schemas', () => {
    describe('DestinationCreateInputSchema', () => {
        it('should validate valid create input', () => {
            const destination = createValidDestination();
            const createInput = {
                slug: destination.slug,
                name: destination.name,
                summary: destination.summary,
                description: destination.description,
                isFeatured: destination.isFeatured,
                moderationState: destination.moderationState,
                visibility: destination.visibility,
                location: destination.location,
                accommodationsCount: destination.accommodationsCount,
                destinationType: destination.destinationType,
                parentDestinationId: destination.parentDestinationId
            };
            expect(() => DestinationCreateInputSchema.parse(createInput)).not.toThrow();
        });

        it('should reject create input with auto-generated fields', () => {
            const destination = createValidDestination();
            const createInput = {
                id: destination.id, // Should be omitted
                slug: destination.slug,
                name: destination.name,
                summary: destination.summary,
                description: destination.description,
                createdAt: new Date() // Should be omitted
            };
            expect(() => DestinationCreateInputSchema.parse(createInput)).toThrow(ZodError);
        });

        it('should validate minimal create input', () => {
            const destination = createValidDestination();
            const createInput = {
                slug: destination.slug,
                name: destination.name,
                summary: destination.summary,
                description: destination.description,
                moderationState: destination.moderationState,
                visibility: destination.visibility,
                location: destination.location,
                destinationType: destination.destinationType
            };
            expect(() => DestinationCreateInputSchema.parse(createInput)).not.toThrow();
        });
    });

    describe('DestinationCreateOutputSchema', () => {
        it('should validate complete destination output', () => {
            const destination = createValidDestination();
            expect(() => DestinationCreateOutputSchema.parse(destination)).not.toThrow();
        });
    });

    describe('DestinationUpdateInputSchema', () => {
        it('should validate partial update input', () => {
            const updateInput = {
                name: faker.location.city(),
                summary: faker.lorem.paragraph().slice(0, 300)
            };
            expect(() => DestinationUpdateInputSchema.parse(updateInput)).not.toThrow();
        });

        it('should reject update input with auto-generated fields', () => {
            const updateInput = {
                id: faker.string.uuid(), // Should be omitted
                name: faker.location.city(),
                createdAt: new Date() // Should be omitted
            };
            expect(() => DestinationUpdateInputSchema.parse(updateInput)).toThrow(ZodError);
        });

        it('should validate update with all optional fields', () => {
            const destination = createValidDestination();
            const updateInput = {
                slug: destination.slug,
                name: destination.name,
                summary: destination.summary,
                description: destination.description,
                isFeatured: !destination.isFeatured,
                location: destination.location,
                media: destination.media,
                accommodationsCount: destination.accommodationsCount + 1
            };
            expect(() => DestinationUpdateInputSchema.parse(updateInput)).not.toThrow();
        });
    });

    describe('DestinationUpdateOutputSchema', () => {
        it('should validate complete destination output', () => {
            const destination = createValidDestination();
            expect(() => DestinationUpdateOutputSchema.parse(destination)).not.toThrow();
        });
    });

    describe('DestinationDeleteOutputSchema', () => {
        it('should validate delete output with success', () => {
            const deleteOutput = {
                success: true,
                deletedAt: new Date()
            };
            expect(() => DestinationDeleteOutputSchema.parse(deleteOutput)).not.toThrow();
        });

        it('should validate delete output without deletedAt', () => {
            const deleteOutput = {
                success: true
            };
            expect(() => DestinationDeleteOutputSchema.parse(deleteOutput)).not.toThrow();
        });

        it('should apply default success value', () => {
            const deleteOutput = {};
            const result = DestinationDeleteOutputSchema.parse(deleteOutput);
            expect(result.success).toBe(true);
        });
    });

    describe('DestinationRestoreOutputSchema', () => {
        it('should validate complete destination output', () => {
            const destination = createValidDestination();
            expect(() => DestinationRestoreOutputSchema.parse(destination)).not.toThrow();
        });
    });
});
