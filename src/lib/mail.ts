// Outbound hire-desk mail via Resend (https://resend.com). Used for staff password-reset links.
// Set RESEND_API_KEY and HIRE_STAFF_MAIL_FROM in Vercel (from address must be a verified domain, or Resend's onboarding address while testing).

import { CONTACT } from "./contact";

export function staffMailConfigured() {
  return Boolean(String(process.env.RESEND_API_KEY || "").trim());
}

export function staffMailFrom() {
  const from = String(process.env.HIRE_STAFF_MAIL_FROM || "").trim();
  return from || "Hire desk <onboarding@resend.dev>";
}

export async function sendStaffEmail(opts: { to: string; subject: string; text: string }) {
  const key = String(process.env.RESEND_API_KEY || "").trim();
  if (!key) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Hire desk mail (dev, not sent)", { to: opts.to, subject: opts.subject, text: opts.text });
      return { sent: false as const, logged: true as const };
    }
    const error = new Error(
      "Email recovery is not set up yet. Add RESEND_API_KEY in Vercel, or ask a desk user to set a new password under Team.",
    );
    (error as Error & { status?: number }).status = 503;
    throw error;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: staffMailFrom(),
      to: [opts.to],
      subject: opts.subject,
      text: opts.text,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Hire desk mail failed", response.status, detail.slice(0, 300));
    const error = new Error("The reset email could not be sent. Please try again, or call " + CONTACT.phoneDisplay + ".");
    (error as Error & { status?: number }).status = 502;
    throw error;
  }
  return { sent: true as const, logged: false as const };
}

export function deskOriginFromRequest(request: Request) {
  const configured = String(process.env.HIRE_DESK_URL || "")
    .trim()
    .replace(/\/$/, "");
  if (configured) return configured;
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  if (!host) return "";
  const proto = request.headers.get("x-forwarded-proto") || (process.env.NODE_ENV === "production" ? "https" : "http");
  return proto + "://" + host;
}
