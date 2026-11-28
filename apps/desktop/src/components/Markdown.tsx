import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { openUrl } from "../lib/open";

// Raw HTML is never parsed (react-markdown skips it by default); sanitize as a second guard.
const schema = {
  ...defaultSchema,
  protocols: { ...defaultSchema.protocols, href: ["https", "http", "mailto"], src: ["https"] },
};

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-game">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, schema]]}
        skipHtml
        components={{
          a: ({ href, children: c }) => (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault();
                if (href) void openUrl(href);
              }}
            >
              {c}
            </a>
          ),
          img: ({ src, alt }) => <img src={typeof src === "string" ? src : undefined} alt={alt ?? ""} loading="lazy" />,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
