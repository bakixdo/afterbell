import { RunView } from "@/components/RunView";
export const metadata = { title: "Analysis · AFTERBELL" };
export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RunView id={id} />;
}
