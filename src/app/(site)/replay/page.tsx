import { redirect } from "next/navigation";
import { replayIndex } from "@/server/replays";
export const dynamic = "force-dynamic";
export default function ReplayIndex() {
  const r = replayIndex()[0];
  if (r) redirect(`/replay/${r.id}`);
  return <div className="ws"><h1>No recorded replay</h1><p className="silver">Record one with <code>npm run replay:capture</code>.</p></div>;
}
