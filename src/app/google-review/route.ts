import { NextResponse } from "next/server";
import { CONTACT, GOOGLE_REVIEW_URL } from "../../lib/contact";

// /google-review: a short link staff can send, which opens The Chequered Flag on Google so customers can leave a
// review (GOOGLE_REVIEW_URL in lib/contact.ts). Until that is set, it shows a short note instead.
export const dynamic = "force-static";

export function GET() {
  if (GOOGLE_REVIEW_URL) return NextResponse.redirect(GOOGLE_REVIEW_URL, 302);
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow"><title>Review us on Google | The Chequered Flag</title></head>' +
    '<body style="font-family:system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:#171717">' +
    "<h1>Review us on Google</h1><p>Thank you for wanting to leave a review. Please search for The Chequered Flag on Google " +
    'Maps, or call us on <a href="tel:' + CONTACT.phoneE164 + '">' + CONTACT.phoneDisplay + "</a>.</p></body></html>";
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
