-- 001_auth_foundation.sql
-- Foundation tables needed for authentication and user management, following
-- docs/database/database-design.md sections 3.1 to 3.3.
--
-- This migration creates tables only. Registration and login logic is not
-- implemented in this milestone. No verification columns are added because the
-- verification method is still an open SRS decision.

CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  email citext,
  phone text,
  password_hash text NOT NULL,
  date_of_birth date NOT NULL,
  role text NOT NULL DEFAULT 'user',
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_username_key UNIQUE (username),
  CONSTRAINT users_username_format
    CHECK (username = lower(username) AND username ~ '^[a-z0-9_]{3,30}$'),
  CONSTRAINT users_contact_required CHECK (email IS NOT NULL OR phone IS NOT NULL),
  CONSTRAINT users_role_check CHECK (role IN ('user', 'moderator')),
  CONSTRAINT users_status_check CHECK (status IN ('active', 'suspended', 'deleted'))
);

-- email is citext, so this unique index is case-insensitive. Multiple NULL
-- values are allowed in PostgreSQL unique indexes.
CREATE UNIQUE INDEX users_email_unique ON users (email);
CREATE UNIQUE INDEX users_phone_unique ON users (phone) WHERE phone IS NOT NULL;

CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  display_name text NOT NULL,
  bio text,
  avatar_url text,
  cover_url text,
  locale text NOT NULL DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_display_name_length
    CHECK (char_length(display_name) BETWEEN 1 AND 80),
  CONSTRAINT profiles_bio_length
    CHECK (bio IS NULL OR char_length(bio) <= 300),
  CONSTRAINT profiles_locale_check CHECK (locale IN ('en', 'am'))
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  refresh_token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  user_agent text,
  ip inet,
  CONSTRAINT sessions_refresh_token_hash_key UNIQUE (refresh_token_hash)
);

CREATE INDEX sessions_user_active_idx
  ON sessions (user_id, revoked_at, expires_at);
