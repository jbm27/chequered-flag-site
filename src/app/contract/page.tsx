import { Suspense } from "react";
import ContractLinkPage from "../../components/ContractLinkPage";

export const metadata = {
  title: "Sign your hire contract",
  robots: { index: false, follow: false }, // each signing link is private to one booking
};

export default function ContractPage() {
  return (
    <main className="mx-auto box-border max-w-[760px] px-[5.5%] py-10 sm:px-6">
      <Suspense fallback={<p className="text-sm text-[#595959]">Loading…</p>}>
        <ContractLinkPage />
      </Suspense>
    </main>
  );
}
