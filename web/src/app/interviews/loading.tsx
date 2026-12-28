import { IfSlow } from "@/components/ui/if-slow";
import { ListLoading } from "@/components/ui/list-loading";

export default function Loading() {
  return <IfSlow><ListLoading title="Interviews" label="Loading your interviews" /></IfSlow>;
}
