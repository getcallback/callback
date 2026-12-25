import { Wordmark } from "@/components/shell/wordmark";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="page-edge page-top pb-24" aria-label="Opening the first meeting"><div className="mx-auto max-w-sentence">
      <Wordmark />
      <Skeleton className="mt-10 h-8 w-1/2" />
      <Skeleton className="mt-3 h-14" />
      <Skeleton className="mt-10 h-64" />
    </div></div>
  );
}
