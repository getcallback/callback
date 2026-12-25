import type { useRouter } from "@/lib/use-router";
import type { Practice, Real, RoundId } from "@/lib/interviews/types";
import { send } from "./use-session";

/** Where a conversation belongs in the list, and so where its way back goes: its job, or its round. */
export const placeOf = ({ kind, job, round }: Practice | Real) => `/interviews?${job?.n ? `application=${job.n}` : kind === "practice" ? `round=${round}` : "view=past"}`;

/** Start a round and open it. `after`: the real interview it follows, in place of the round. Resolves to an error sentence, or null when it is on its way. */
export async function startPractice(router: ReturnType<typeof useRouter>, input: ({ round: RoundId } | { after: string }) & { n: string | null; story?: string; track?: string; write?: string | null }): Promise<string | null> {
  const { data, error } = await send<{ id: string }>("/api/interviews", { do: "practice", ...input });
  if (data) router.push(`/interviews/${data.id}`);
  return error;
}
