import { AgentsContent } from "@/components/AgentsContent";
export const dynamic = "force-dynamic";
export const metadata = { title: "Agents · AFTERBELL" };
export default function AppAgentsPage() {
  return <div className="ws"><AgentsContent inApp /></div>;
}
