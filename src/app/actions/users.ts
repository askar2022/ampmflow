"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { canManageUsers, getSession, hashPassword, isPlatformAdmin } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { markInquirySetup } from "@/lib/inquiries";
import { roleLabel } from "@/lib/format";
import {
  emailSchoolApproved,
  emailStaffAccountCreated,
} from "@/lib/school-request-email";
import { assignCompanySchools } from "@/lib/company-access";
import {
  assignUniqueSlug,
  schoolLoginUrl,
  schoolSlugForId,
} from "@/lib/school-slug";
import { PENDING_ROLE, ROLES, type Role } from "@/lib/types";

function companyFail(reason: string, detail?: string): never {
  const extra = detail
    ? `&detail=${encodeURIComponent(detail.replace(/\s+/g, " ").slice(0, 160))}`
    : "";
  redirect(`/platform?error=${encodeURIComponent(reason)}${extra}`);
}

function prismaError(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error
      ? String((error as { code?: string }).code || "")
      : "";
  const message = error instanceof Error ? error.message : "";
  return { code, message };
}

export async function createUser(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session || !canManageUsers(session.role)) {
    return;
  }

  const name = String(formData.get("name") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const role = String(formData.get("role") || "") as Role;
  const password = String(formData.get("password") || "");
  const teacherId = String(formData.get("teacherId") || "") || null;
  const assignedBus = String(formData.get("assignedBus") || "").trim() || null;

  if (!name || !email || !role || !password) {
    return;
  }

  try {
    await prisma.user.create({
      data: {
        schoolId: session.schoolId,
        name,
        email,
        role,
        teacherId: role === "TEACHER" ? teacherId : null,
        assignedBus: role === "BUS_ASSISTANT" ? assignedBus : null,
        passwordHash: await hashPassword(password),
        active: true,
      },
    });
  } catch {
    return;
  }

  await writeAudit({
    user: session,
    action: "CREATE_USER",
    newPlan: { name, email, role },
  });

  const school = await prisma.school.findUnique({
    where: { id: session.schoolId },
    select: { name: true },
  });
  const slug = await schoolSlugForId(session.schoolId).catch(() => "");
  const loginUrl = slug
    ? schoolLoginUrl(slug)
    : "https://www.ampmflow.com/login";
  await emailStaffAccountCreated({
    schoolName: school?.name || "your school",
    name,
    email,
    roleLabel: roleLabel(role),
    temporaryPassword: password,
    loginUrl,
    addedByName: session.name,
    addedByEmail: session.email,
  }).catch(() => undefined);

  revalidatePath("/admin/users");
}

export async function resetUserPassword(formData: FormData): Promise<{
  ok: boolean;
  company?: boolean;
  error?: string;
}> {
  const session = await getSession();
  if (!session || !canManageUsers(session.role)) {
    return { ok: false, error: "Only administrators can change passwords." };
  }

  const id = String(formData.get("id") || "");
  const password = String(formData.get("password") || "");
  if (!id || password.length < 4) {
    return { ok: false, error: "Password must be at least 4 characters." };
  }

  const user = await prisma.user.findFirst({
    where: { id, schoolId: session.schoolId },
  });
  if (!user || user.role === PENDING_ROLE) {
    return { ok: false, error: "That user was not found at this school." };
  }

  await prisma.user.update({
    where: { id },
    data: { passwordHash: await hashPassword(password), active: true },
  });

  await writeAudit({
    user: session,
    action: "RESET_USER_PASSWORD",
    newPlan: { name: user.name, email: user.email },
  });

  revalidatePath("/admin/users");
  return { ok: true, company: user.role === "BUS_COMPANY" };
}

export async function toggleUserAction(formData: FormData) {
  const id = String(formData.get("id") || "");
  if (id) await toggleUser(id);
}

export async function toggleUser(id: string) {
  const session = await getSession();
  if (!session || !canManageUsers(session.role)) {
    return { ok: false, error: "Only administrators can manage users." };
  }
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) return { ok: false, error: "User not found." };
  if (user.role === PENDING_ROLE) {
    return { ok: false, error: "Approve or reject this request first." };
  }
  if (user.id === session.id) {
    return { ok: false, error: "You cannot remove your own account." };
  }
  await prisma.user.update({
    where: { id },
    data: { active: !user.active },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

export async function approveUser(formData: FormData) {
  const session = await getSession();
  if (!session || !canManageUsers(session.role)) {
    return;
  }

  const id = String(formData.get("id") || "");
  const role = String(formData.get("role") || "") as Role;
  const teacherId = String(formData.get("teacherId") || "") || null;
  const assignedBus = String(formData.get("assignedBus") || "").trim() || null;

  if (!id || !ROLES.includes(role)) {
    return;
  }

  const platform = await isPlatformAdmin(session);
  const user = await prisma.user.findFirst({
    where: platform
      ? { id, role: PENDING_ROLE }
      : { id, schoolId: session.schoolId, role: PENDING_ROLE },
  });
  if (!user) {
    return;
  }

  await prisma.user.update({
    where: { id },
    data: {
      role,
      active: true,
      teacherId: role === "TEACHER" ? teacherId : null,
      assignedBus: role === "BUS_ASSISTANT" ? assignedBus : null,
    },
  });

  await writeAudit({
    user: session,
    action: "APPROVE_USER",
    newPlan: { name: user.name, email: user.email, role },
  });

  const school = await prisma.school.findUnique({
    where: { id: user.schoolId },
    select: { name: true },
  });
  await emailSchoolApproved({
    schoolName: school?.name || "your school",
    name: user.name,
    email: user.email,
  }).catch(() => undefined);

  revalidatePath("/admin/users");
}

export async function createSchoolForDemo(formData: FormData) {
  const session = await getSession();
  if (!session || !canManageUsers(session.role)) return;
  if (!(await isPlatformAdmin(session))) return;

  const schoolName = String(formData.get("schoolName") || "").trim();
  const name = String(formData.get("name") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const password = String(formData.get("password") || "");
  const requestedSlug = String(formData.get("slug") || "").trim();
  if (!schoolName || !name || !email || password.length < 8) return;

  const takenUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true, role: true, schoolId: true },
  });
  const schools = await prisma.school.findMany({ select: { id: true, name: true } });
  const takenSchool = schools.find(
    (row) => row.name.toLowerCase().replace(/\s+/g, " ") === schoolName.toLowerCase().replace(/\s+/g, " "),
  );

  if (takenUser?.role === PENDING_ROLE) {
    await prisma.user.update({
      where: { id: takenUser.id },
      data: { role: "ADMINISTRATOR", active: true, passwordHash: await hashPassword(password) },
    });
    const school = await prisma.school.findUnique({
      where: { id: takenUser.schoolId },
      select: { name: true },
    });
    const slug = await assignUniqueSlug(
      takenUser.schoolId,
      school?.name || schoolName,
      requestedSlug,
    );
    await markInquirySetup(email, school?.name || schoolName);
    await emailSchoolApproved({
      schoolName: school?.name || schoolName,
      name,
      email,
      loginUrl: schoolLoginUrl(slug),
    }).catch(() => undefined);
    revalidatePath("/platform");
    return;
  }

  if (takenUser) return;

  const school =
    takenSchool ||
    (await prisma.school.create({
      data: { name: schoolName, timezone: "America/Chicago" },
      select: { id: true, name: true },
    }));
  await prisma.schoolSettings
    .create({ data: { id: randomUUID(), schoolId: school.id } })
    .catch(() => undefined);
  await prisma.user.create({
    data: {
      schoolId: school.id,
      name,
      email,
      role: "ADMINISTRATOR",
      passwordHash: await hashPassword(password),
      active: true,
    },
  });
  const slug = await assignUniqueSlug(school.id, school.name, requestedSlug);
  await markInquirySetup(email, school.name);
  await emailSchoolApproved({
    schoolName: school.name,
    name,
    email,
    loginUrl: schoolLoginUrl(slug),
  }).catch(() => undefined);
  revalidatePath("/platform");
}

export async function createBusCompanyForDemo(formData: FormData) {
  const session = await getSession();
  if (!session || !canManageUsers(session.role)) return;
  if (!(await isPlatformAdmin(session))) return;

  const email = String(formData.get("email") || "").trim().toLowerCase();
  const companyName =
    String(formData.get("companyName") || "").trim() ||
    email.split("@")[0] ||
    "Bus company";
  const password = String(formData.get("password") || "");
  const schoolIds = formData
    .getAll("schoolId")
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  if (!email || !email.includes("@") || password.length < 8) {
    companyFail("name");
  }

  const schools = await prisma.school.findMany({ select: { id: true } });
  const allowed = new Set(schools.map((row) => row.id));
  const selected = schoolIds.filter((id) => allowed.has(id));
  const homeId = selected[0] || schools[0]?.id;
  if (!homeId) companyFail("schools");

  const taken = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true, role: true },
  });
  if (taken && taken.role !== "BUS_COMPANY" && taken.role !== PENDING_ROLE) {
    companyFail("exists");
  }

  try {
    if (taken) {
      await prisma.user.update({
        where: { id: taken.id },
        data: {
          name: companyName,
          email,
          schoolId: homeId,
          role: "BUS_COMPANY",
          passwordHash: await hashPassword(password),
          active: true,
        },
      });
    } else {
      await prisma.user.create({
        data: {
          schoolId: homeId,
          name: companyName,
          email,
          role: "BUS_COMPANY",
          passwordHash: await hashPassword(password),
          active: true,
        },
      });
    }
  } catch (error) {
    const { code, message } = prismaError(error);
    if (code === "P2002" || /unique/i.test(message)) {
      companyFail("exists");
    }
    companyFail("save", code || message || "database");
  }

  if (selected.length) {
    await assignCompanySchools(email, selected).catch(() => undefined);
  }
  revalidatePath("/platform");
  redirect("/platform?saved=company");
}

export async function updateBusCompanyName(formData: FormData) {
  const session = await getSession();
  if (!session || !(await isPlatformAdmin(session))) return;

  const userId = String(formData.get("userId") || "").trim();
  const companyName = String(formData.get("companyName") || "").trim();
  if (!userId || !companyName) return;

  const company = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true },
  });
  if (!company || company.role !== "BUS_COMPANY") return;

  await prisma.user.update({
    where: { id: company.id },
    data: { name: companyName },
  });
  revalidatePath("/platform");
  revalidatePath("/company");
}

export async function updateBusCompanySchools(formData: FormData) {
  const session = await getSession();
  if (!session || !(await isPlatformAdmin(session))) return;

  const userId = String(formData.get("userId") || "").trim();
  const schoolIds = formData
    .getAll("schoolId")
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  if (!userId || !schoolIds.length) return;

  const company = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true },
  });
  if (!company || company.role !== "BUS_COMPANY") return;

  const schools = await prisma.school.findMany({ select: { id: true } });
  const allowed = new Set(schools.map((row) => row.id));
  const selected = schoolIds.filter((id) => allowed.has(id));
  if (!selected.length) return;

  await prisma.user.update({
    where: { id: company.id },
    data: { schoolId: selected[0] },
  });
  await assignCompanySchools(company.email, selected);
  revalidatePath("/platform");
}

export async function rejectUser(formData: FormData) {
  const session = await getSession();
  if (!session || !canManageUsers(session.role)) {
    return;
  }

  const id = String(formData.get("id") || "");
  if (!id) {
    return;
  }

  const platform = await isPlatformAdmin(session);
  const user = await prisma.user.findFirst({
    where: platform
      ? { id, role: PENDING_ROLE }
      : { id, schoolId: session.schoolId, role: PENDING_ROLE },
  });
  if (!user) {
    return;
  }

  const schoolId = user.schoolId;
  await prisma.user.delete({ where: { id } });
  const leftover = await prisma.user.count({ where: { schoolId } });
  if (leftover === 0 && schoolId !== session.schoolId) {
    await prisma.school.delete({ where: { id: schoolId } }).catch(() => undefined);
  }

  await writeAudit({
    user: session,
    action: "REJECT_USER",
    newPlan: { name: user.name, email: user.email },
  });

  revalidatePath("/admin/users");
}

export async function resetSchoolLoginPassword(formData: FormData) {
  const session = await getSession();
  if (!session || !(await isPlatformAdmin(session))) return;

  const id = String(formData.get("userId") || "");
  const password = String(formData.get("password") || "");
  if (!id || password.length < 8) {
    redirect("/platform?error=password");
  }

  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, schoolId: true },
  });
  if (!user) {
    redirect("/platform?error=password");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(password), active: true },
  });
  await writeAudit({
    user: session,
    action: "RESET_SCHOOL_LOGIN",
    newPlan: { name: user.name, email: user.email, role: user.role },
  });
  revalidatePath("/platform");
  redirect(
    user.role === "BUS_COMPANY"
      ? "/platform?saved=companypass"
      : "/platform?saved=password",
  );
}
