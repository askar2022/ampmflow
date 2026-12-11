-- Additive only. Safe to run more than once in the Supabase SQL editor.
CREATE INDEX IF NOT EXISTS "Student_schoolId_active_lastName_firstName_idx"
  ON "Student" ("schoolId", active, "lastName", "firstName");

CREATE INDEX IF NOT EXISTS "TemporaryChange_studentId_undone_status_endDate_idx"
  ON "TemporaryChange" ("studentId", undone, status, "endDate");

CREATE INDEX IF NOT EXISTS "ChangeRequest_schoolId_status_createdAt_idx"
  ON "ChangeRequest" ("schoolId", status, "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "GateDayStatus_schoolId_date_idx"
  ON "GateDayStatus" ("schoolId", date);

CREATE INDEX IF NOT EXISTS "AuditLog_schoolId_studentId_createdAt_idx"
  ON "AuditLog" ("schoolId", "studentId", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "User_schoolId_role_active_idx"
  ON "User" ("schoolId", role, active);

CREATE INDEX IF NOT EXISTS "ChangeEvent_schoolId_createdAt_idx"
  ON "ChangeEvent" ("schoolId", "createdAt");
