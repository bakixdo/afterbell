import { SiteFooter } from "@/components/SiteFooter";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="frame">
      {children}
      <SiteFooter />
    </div>
  );
}
