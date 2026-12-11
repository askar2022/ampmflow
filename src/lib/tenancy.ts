import { canCompanyAccessSchool } from "./company-access";
import { loadStudent } from "./transportation";
import type { SessionUser } from "./types";

export async function userCanAccessSchool(
  user: SessionUser,
  schoolId: string,
) {
  if (user.schoolId === schoolId) return true;
  if (user.role === "BUS_COMPANY") {
    return canCompanyAccessSchool(user, schoolId);
  }
  return false;
}

export async function loadAccessibleStudent(
  user: SessionUser,
  studentId: string,
  day?: string,
) {
  const loaded = await loadStudent(studentId, day);
  if (!loaded) return null;
  if (!(await userCanAccessSchool(user, loaded.record.schoolId))) {
    return null;
  }
  return loaded;
}
