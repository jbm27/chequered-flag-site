// One-shot hire-desk password reset from Vercel env (HIRE_STAFF_FORCE_PASSWORD).
export function staffForcePasswordEnabled(value: string | undefined) {
  const text = String(value || "")
    .trim()
    .toLowerCase();
  return text === "1" || text === "true" || text === "yes";
}
