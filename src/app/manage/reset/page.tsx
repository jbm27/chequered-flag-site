import HireDeskReset from "../../../components/HireDeskReset";

export const metadata = {
  title: "Reset hire desk password",
  robots: { index: false, follow: false },
};

export default function ManageResetPage({ searchParams }: { searchParams?: { token?: string } }) {
  return (
    <div className="min-h-[70vh] bg-[#f7f7f5] text-[15px] text-[#171717]">
      <HireDeskReset token={String(searchParams?.token || "")} />
    </div>
  );
}
