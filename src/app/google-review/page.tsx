import { redirect } from "next/navigation";
import { CONTACT, GOOGLE_REVIEW_URL } from "../../lib/contact";

// /google-review: a short link staff can send, which opens The Chequered Flag's Google review page
// (GOOGLE_REVIEW_URL in lib/contact.ts). Until that is set, it shows a short note instead.
export const metadata = {
  title: "Review us on Google",
  robots: { index: false, follow: false },
};

export default function GoogleReviewPage() {
  if (GOOGLE_REVIEW_URL) redirect(GOOGLE_REVIEW_URL);
  return (
    <main className="mx-auto box-border max-w-[720px] px-[5.5%] py-12 sm:px-6">
      <h1 className="text-[28px] font-bold tracking-[-0.02em]">Review us on Google</h1>
      <p className="mt-2 text-[15px] text-[#3f3f3f]">
        Our Google review page isn&apos;t linked here yet. Thank you for wanting to leave a review: please search for The
        Chequered Flag on Google Maps, or call us on{" "}
        <a href={"tel:" + CONTACT.phoneE164} className="font-bold underline">
          {CONTACT.phoneDisplay}
        </a>
        .
      </p>
    </main>
  );
}
