const SPED_TAG = "[SPED]";

export function isSpedNotes(notes?: string | null) {
  return /\[SPED\]/i.test(notes || "");
}

export function withSpedTag(notes: string, sped: boolean) {
  const cleaned = (notes || "").replace(/\s*\[SPED\]\s*/gi, " ").trim();
  if (!sped) return cleaned;
  return cleaned ? `${SPED_TAG} ${cleaned}` : SPED_TAG;
}
