import type { TaskRow } from "./runs";

export function publicTask(t: TaskRow) {
  const out = t.output_json ? JSON.parse(t.output_json) : null;
  const proc = t.process_json ? JSON.parse(t.process_json) : null;
  return {
    id: t.id, specialist: t.specialist, executor: t.executor, status: t.status, attempt: t.attempt, error: t.error,
    startedAt: t.started_at, finishedAt: t.finished_at, dependsOn: JSON.parse(t.depends_on),
    result: out?.result ? { status: out.result.status, reason: out.result.reason, claims: out.result.claims, evidenceCount: out.result.evidence.length } : null,
    findings: out?.findings ?? null,
    process: proc ? { executor: proc.executor, pid: proc.pid ?? null, exitCode: proc.exitCode ?? null, durationMs: proc.durationMs ?? null, timedOut: proc.timedOut ?? false } : null,
  };
}

