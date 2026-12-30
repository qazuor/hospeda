/**
 * @module entities/conversation
 *
 * Public API for the conversation feature schemas (SPEC-085).
 *
 * Re-exports all named symbols from the eight schema files in this directory.
 */

// Access / token schemas
export * from './conversation.access.schema.js';
// Admin search schemas
export * from './conversation.admin-search.schema.js';

// CRUD operation schemas
export * from './conversation.crud.schema.js';
// HTTP request / response schemas and error reason discriminator
export * from './conversation.http.schema.js';
// Query / pagination schemas
export * from './conversation.query.schema.js';
// Relation-enriched schemas
export * from './conversation.relations.schema.js';
// Base entity schemas
export * from './conversation.schema.js';
export * from './conversation-listing.schema.js';
export * from './conversation-requested-units.schema.js';
export * from './message.schema.js';
