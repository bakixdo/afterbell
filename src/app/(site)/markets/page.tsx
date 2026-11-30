import { MarketsPage } from "@/components/MarketsPage";
export const dynamic = "force-dynamic";
export const metadata = { title: "Markets · AFTERBELL" };
export default function Page() {
  return <div className="section"><MarketsPage analyzeHref="/app/analyze" /></div>;
}
