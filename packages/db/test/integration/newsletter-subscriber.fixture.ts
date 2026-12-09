/** Isolated schema for the newsletter model's cross-connection tests. */
export const newsletterFixtureSql = `
    CREATE TABLE users (
        id uuid PRIMARY KEY, email text NOT NULL, email_verified boolean NOT NULL,
        deleted_at timestamptz, newsletter_signup_consent jsonb,
        newsletter_profile_refused boolean NOT NULL DEFAULT false, settings jsonb
    );
    CREATE TABLE partners (id uuid PRIMARY KEY, owner_user_id uuid REFERENCES users(id));
    CREATE TABLE newsletter_subscribers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id),
        email text NOT NULL, channel text NOT NULL DEFAULT 'email',
        status text NOT NULL DEFAULT 'pending_verification',
        locale text DEFAULT 'es', source text DEFAULT 'web_footer', preferences jsonb,
        consent_ip text, consent_ua text, consent_version text, subscribed_at timestamptz,
        verified_at timestamptz, unsubscribed_at timestamptz, bounced_at timestamptz,
        complained_at timestamptz, created_at timestamptz, updated_at timestamptz,
        deleted_at timestamptz
    );
    CREATE UNIQUE INDEX subscriber_live_user_channel
        ON newsletter_subscribers (user_id, channel) WHERE deleted_at IS NULL;
`;
