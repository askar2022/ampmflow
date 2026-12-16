/** Turn 308-391-2861 or 13083912861 into +13083912861. Partial numbers stay as typed. */
export function toE164(value: string) {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (trimmed.startsWith("+") && digits.length >= 10) return `+${digits}`;
  return "";
}

export function formatPhonePlus(value: string) {
  return toE164(value) || value;
}
