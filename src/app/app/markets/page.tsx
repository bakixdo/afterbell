import { MarketsPage } from "@/components/MarketsPage";
export const dynamic = "force-dynamic";
export const metadata = { title: "Markets · AFTERBELL" };
export default function Page() {
  return <div className="ws"><MarketsPage analyzeHref="/app/analyze" /></div>;
}
