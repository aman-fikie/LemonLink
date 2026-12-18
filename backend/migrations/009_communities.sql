-- 009_communities.sql
-- Communities and approval-based membership (FR-58 to FR-65).
-- Follows docs/database/database-design.md section 3.12 and
-- docs/database/communities-schema.md.
--
-- community_members contains approved members only. Membership requests keep
-- their full history (pending, approved, rejected, cancelled). A partial unique
-- index allows at most one pending request per (community_id, user_id).

CREATE TABLE communities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT communities_name_length CHECK (
    char_length(btrim(name)) BETWEEN 3 AND 80
  ),
  CONSTRAINT communities_description_length CHECK (
    char_length(btrim(description)) BETWEEN 1 AND 500
  ),
  CONSTRAINT communities_category_length CHECK (
    char_length(btrim(category)) BETWEEN 1 AND 50
  ),
  CONSTRAINT communities_avatar_url_length CHECK (
    avatar_url IS NULL OR char_length(avatar_url) <= 500
  )
);

-- Community names are unique case-insensitively.
CREATE UNIQUE INDEX communities_name_unique_idx
  ON communities (lower(name));

CREATE INDEX communities_created_idx
  ON communities (created_at DESC, id DESC);

CREATE INDEX communities_owner_idx
  ON communities (owner_id);

CREATE TABLE community_members (
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id),
  CONSTRAINT community_members_role_check
    CHECK (role IN ('owner', 'admin', 'member'))
);

CREATE INDEX community_members_user_idx
  ON community_members (user_id);

CREATE TABLE community_membership_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  CONSTRAINT community_membership_requests_status_check
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled'))
);

-- One pending request per user per community. Approved/rejected history rows
-- do not block a later request.
CREATE UNIQUE INDEX community_membership_requests_pending_unique
  ON community_membership_requests (community_id, user_id)
  WHERE status = 'pending';

-- Admin request list by status, newest first.
CREATE INDEX community_membership_requests_admin_idx
  ON community_membership_requests (community_id, status, created_at DESC, id DESC);

-- "My requests" lookups.
CREATE INDEX community_membership_requests_user_idx
  ON community_membership_requests (user_id, status);
