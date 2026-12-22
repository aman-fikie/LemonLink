-- 012_remove_communities.sql
-- Remove the discontinued communities feature and its report target type.

DELETE FROM moderation_actions WHERE target_type = 'community';
DELETE FROM reports WHERE target_type = 'community';

ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_target_type_check;
ALTER TABLE reports
  ADD CONSTRAINT reports_target_type_check
  CHECK (target_type IN ('user', 'post', 'story', 'message'));

DROP TABLE IF EXISTS community_membership_requests;
DROP TABLE IF EXISTS community_members;
DROP TABLE IF EXISTS communities;
