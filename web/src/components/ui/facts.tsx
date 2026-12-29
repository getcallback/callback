import { cn } from "@/lib/cn";

/** Short facts, each under its name, read across. */
export function Facts({ facts, className }: { facts: [string, React.ReactNode][]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-2 gap-x-6 gap-y-4 @sentence:grid-cols-3", className)}>
      {facts.map(([name, value]) => <div key={name} className={cn(typeof value === "string" && value.length > 60 && "col-span-full")}><dt className="text-xs text-quiet">{name}</dt><dd className="text-sm font-medium first-letter:uppercase">{value}</dd></div>)}
    </dl>
  );
}

/** What speaks for it and what speaks against it, side by side on one quiet sheet. */
export function Verdict({ good, catch: worry, level: Heading = "h3" }: { good?: [string, React.ReactNode]; catch?: [string, React.ReactNode]; level?: "h2" | "h3" }) {
  return (
    <section className="@container">
      <div className={cn("grid grid-cols-1 gap-x-10 gap-y-4 rounded-2xl bg-soft px-5 py-4", good && worry && "@sentence:grid-cols-2")}>
        {[good, worry].map((point) => point && (
          <div key={point[0]}>
            <Heading className={cn("text-sm font-semibold", point === worry && "text-careful")}>{point[0]}</Heading>
            <p className="mt-1 text-pretty">{point[1]}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
