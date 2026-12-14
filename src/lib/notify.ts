import { COMPANY, CONTACT } from "./contact";

// Emails the customer the link to sign their hire contract (Homer, 14 Dec 2026), through Resend
// (https://resend.com), called with fetch. Switched off until these are set in Vercel:
//   RESEND_API_KEY        the sending key from Resend (secret)
//   CONTRACT_EMAIL_FROM   for example: The Chequered Flag <reception@chequeredflag.co.ke> (a verified domain)
//   CONTRACT_EMAIL_REPLY_TO  optional: where the customer's replies go
//   SITE_URL              optional: the address links start with, for example https://www.thechequeredflag.net

export function contractEmailReady() {
  return Boolean(process.env.RESEND_API_KEY && process.env.CONTRACT_EMAIL_FROM);
}

// The address the signing link starts with. On the desk the page's own address is used; automatic emails use
// SITE_URL, or the website on production, or this preview's address on a Vercel preview.
export function siteUrl(origin?: string) {
  const clean = (u: string) => u.trim().replace(/\/+$/, "");
  if (process.env.SITE_URL) return clean(process.env.SITE_URL);
  if (origin && /^https?:\/\/[^/\s]+$/.test(origin)) return clean(origin);
  if (process.env.VERCEL_ENV === "production") return "https://www.thechequeredflag.net";
  const host = process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL;
  return host ? "https://" + clean(host) : "http://localhost:" + (process.env.PORT || "3000");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type ContractEmail = { to: string; name: string; reference: string; link: string; version: number; reason: string };

export function contractEmailContent(m: ContractEmail) {
  const amended = m.version > 1;
  const first = m.name.trim().split(/\s+/)[0] || "there";
  const subject = (amended ? "Amended hire contract for booking " : "Your hire contract for booking ") + m.reference + ": please sign";
  const lines = amended
    ? ["The cars on your booking " + m.reference + " have changed, so your hire contract has been amended.", "What changed: " + m.reason + ".", "Please read the amendment and sign it here:"]
    : ["Thank you for booking with " + COMPANY.name + ". Your hire contract for booking " + m.reference + " is ready.", "Please read it and sign it before you collect the car:"];
  const footer = "Any questions? Reply to this email, or call or WhatsApp us on " + CONTACT.phoneDisplay + ".";
  const text = ["Hello " + first + ",", "", ...lines, m.link, "", footer, "", COMPANY.name].join("\n");
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#171717;max-width:560px">` +
    `<p>Hello ${esc(first)},</p>` +
    lines.map((l) => `<p>${esc(l)}</p>`).join("") +
    `<p><a href="${esc(m.link)}" style="display:inline-block;background:#171717;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">` +
    (amended ? "Read and sign the amendment" : "Read and sign your contract") +
    `</a></p>` +
    `<p style="font-size:13px;color:#595959">If the button doesn't work, copy this link into your browser:<br>${esc(m.link)}</p>` +
    `<p>${esc(footer)}</p><p>${esc(COMPANY.name)}</p></div>`;
  return { subject, text, html };
}

// Sends one email. Never throws: the result says whether it went.
export async function sendContractEmail(m: ContractEmail): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (!contractEmailReady()) return { ok: false, error: "Email sending isn't set up." };
  const { subject, text, html } = contractEmailContent(m);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.CONTRACT_EMAIL_FROM,
        to: [m.to],
        ...(process.env.CONTRACT_EMAIL_REPLY_TO ? { reply_to: process.env.CONTRACT_EMAIL_REPLY_TO } : {}),
        subject,
        text,
        html,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const body = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!r.ok) return { ok: false, error: ("The email service said: " + (body.message || "error " + r.status)).slice(0, 300) };
    return { ok: true, id: String(body.id || "") };
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.name === "TimeoutError" ? "The email service didn't answer." : "The email could not be sent." };
  }
}
