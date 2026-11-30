import { AgentsContent } from "@/components/AgentsContent";
export const dynamic = "force-dynamic";
export const metadata = { title: "Agents · AFTERBELL" };
export default function AgentsPage() {
  return <div className="section"><AgentsContent /></div>;
}
