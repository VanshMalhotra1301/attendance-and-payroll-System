-- Detach activity_logs.actorUserId foreign key so permanently deleting a User
-- preserves append-only historical audit log rows without triggering ON DELETE SET NULL updates
-- blocked by trg_activity_logs_immutable.

ALTER TABLE "activity_logs" DROP CONSTRAINT IF EXISTS "activity_logs_actorUserId_fkey";
