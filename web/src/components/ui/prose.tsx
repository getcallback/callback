import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { noMarkdownImages } from "@/lib/markdown-options.mjs";

/** Markdown the agent wrote. Links open in a new tab; pictures from the web are never loaded. */
export function Prose({ children }: { children: string }) {
  return (
    <div className="prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} {...noMarkdownImages} components={{
        a: ({ href, children: words }) => <a href={href} target="_blank" rel="noreferrer">{words}</a>,
        table: ({ children: rows }) => <table tabIndex={0}>{rows}</table>, // a wide one scrolls sideways, and the keyboard has to reach it
      }}>{children}</ReactMarkdown>
    </div>
  );
}
