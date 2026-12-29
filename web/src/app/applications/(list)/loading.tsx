import { IfSlow } from "@/components/ui/if-slow";
import { ListLoading } from "@/components/ui/list-loading";

/** The layout under this one reads the list, so this stands above it. */
export default function Loading() {
  return <IfSlow><ListLoading title="Applications" label="Loading your applications" /></IfSlow>;
}
