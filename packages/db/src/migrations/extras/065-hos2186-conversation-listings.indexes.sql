-- Mirror the per-identity uniqueness rules of 006 for the new listing FKs.
CREATE UNIQUE INDEX IF NOT EXISTS conversations_user_venue_unique
    ON conversations (user_id, venue_id)
    WHERE venue_id IS NOT NULL AND user_id IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS conversations_user_experience_unique
    ON conversations (user_id, experience_id)
    WHERE experience_id IS NOT NULL AND user_id IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS conversations_email_venue_unique
    ON conversations (anonymous_email, venue_id)
    WHERE venue_id IS NOT NULL AND anonymous_email IS NOT NULL
      AND anonymous_email_verified AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS conversations_email_experience_unique
    ON conversations (anonymous_email, experience_id)
    WHERE experience_id IS NOT NULL AND anonymous_email IS NOT NULL
      AND anonymous_email_verified AND deleted_at IS NULL;
