import { memo } from "react";
import Markdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
const strong = ({ children }: { children?: React.ReactNode }) => (
  <p>
    <strong>{children}</strong>
  </p>
);
const block =
  "h1 h2 h3 h4 h5 h6 ul ol li blockquote pre table thead tbody tr th td hr".split(
    " ",
  );
// Same rules as the website, so a question looks the way its author previewed
// it: plain text keeps its line breaks, and only text with maths is parsed.
export const MathText = memo(function MathText({
  text,
  inline = false,
  className = "",
  id,
}: {
  text: string;
  inline?: boolean;
  className?: string;
  id?: string;
}) {
  const maths = text.includes("$") || /```math\b/.test(text);
  const Tag = inline ? "span" : "div";
  return (
    <Tag id={id} className={`math ${maths ? "" : "plain"} ${className}`}>
      {maths ? (
        <Markdown
          skipHtml
          remarkPlugins={[remarkMath]}
          rehypePlugins={[
            [
              rehypeKatex,
              { trust: false, strict: "error", maxExpand: 1000, maxSize: 20 },
            ],
          ]}
          disallowedElements={inline ? block : []}
          unwrapDisallowed
          components={{
            p: ({ children }) =>
              inline ? <span>{children}</span> : <p>{children}</p>,
            a: ({ children }) => <span>{children}</span>,
            img: () => null,
            h1: strong,
            h2: strong,
            h3: strong,
            h4: strong,
            h5: strong,
            h6: strong,
          }}
        >
          {text}
        </Markdown>
      ) : (
        text
      )}
    </Tag>
  );
});
