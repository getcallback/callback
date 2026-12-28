import { PaneLoading } from "@/components/interviews/pane";
import { IfSlow } from "@/components/ui/if-slow";

export default function Loading() {
  return <IfSlow><PaneLoading /></IfSlow>;
}
