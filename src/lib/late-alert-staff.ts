import { parentSmsNumbers } from "./sms";
import { supabaseAdmin } from "./supabase-admin";

export type LateAlertStaffPhones = {
  phone1: string;
  phone2: string;
};

export async function loadLateAlertStaffPhones(
  schoolId: string,
): Promise<LateAlertStaffPhones> {
  const empty = { phone1: "", phone2: "" };
  const db = supabaseAdmin();
  if (!db) return empty;
  const { data, error } = await db
    .from("SchoolSettings")
    .select("lateAlertStaffPhone1, lateAlertStaffPhone2")
    .eq("schoolId", schoolId)
    .maybeSingle();
  if (error) {
    console.error("Supabase late-alert staff phones failed", error.message);
    return empty;
  }
  return {
    phone1: String(data?.lateAlertStaffPhone1 || ""),
    phone2: String(data?.lateAlertStaffPhone2 || ""),
  };
}

export async function saveLateAlertStaffPhones(
  schoolId: string,
  phones: LateAlertStaffPhones,
) {
  const phone1 = phones.phone1.trim();
  const phone2 = phones.phone2.trim();
  if (phone1 && !parentSmsNumbers(phone1).length) {
    return { ok: false as const, error: "Staff phone 1 is not a valid mobile number." };
  }
  if (phone2 && !parentSmsNumbers(phone2).length) {
    return { ok: false as const, error: "Staff phone 2 is not a valid mobile number." };
  }

  const db = supabaseAdmin();
  if (!db) {
    return {
      ok: false as const,
      error: "Could not save staff phones. The HTTPS database is not connected.",
    };
  }

  const { data: existing } = await db
    .from("SchoolSettings")
    .select("id")
    .eq("schoolId", schoolId)
    .maybeSingle();

  const payload = {
    lateAlertStaffPhone1: phone1,
    lateAlertStaffPhone2: phone2,
  };
  const result = existing?.id
    ? await db.from("SchoolSettings").update(payload).eq("schoolId", schoolId)
    : await db.from("SchoolSettings").insert({ schoolId, ...payload });

  if (result.error) {
    console.error("Supabase late-alert staff save failed", result.error.message);
    return {
      ok: false as const,
      error: "Could not save staff phones right now.",
    };
  }

  return {
    ok: true as const,
    phones: { phone1, phone2 },
  };
}

export function lateAlertStaffSmsNumbers(phones: LateAlertStaffPhones) {
  return parentSmsNumbers(phones.phone1, phones.phone2);
}
