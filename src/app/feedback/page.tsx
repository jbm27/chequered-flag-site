import FeedbackForm from "../../components/FeedbackForm";

export const metadata = {
  title: "Tell us how we did",
  robots: { index: false, follow: false }, // a private link staff give to customers
};

export default function FeedbackPage() {
  return (
    <main className="relative mx-auto box-border max-w-[720px] px-[5.5%] py-12 sm:px-6">
      <FeedbackForm />
    </main>
  );
}
