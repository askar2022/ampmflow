export function leavesSchoolReason(reason?: string | null) {
  return /transfer|withdrawn|left school|enrolled at another|moved out of service/i.test(
    reason || "",
  );
}
