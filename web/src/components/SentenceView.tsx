/**
 * The exact QCS-1 sentence, line by line: each address on its own line, labels
 * in bold. Only styling is added; copying the block gives the exact text.
 */
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const LABEL = /(@[a-z0-9][a-z0-9._-]{0,31})/;

/** With `compareTo`, lines that differ from the same line there are marked (for the hacked-screen drill). */
export function SentenceView({ sentence, caption, compareTo }: { sentence: string; caption?: string; compareTo?: string }) {
  const other = compareTo?.split("\n");
  return (
    <figure className="sentence-figure">
      {caption && <figcaption>{caption}</figcaption>}
      <pre className="sentence" aria-label="The exact text that is signed">
        {sentence.split("\n").map((line, i, all) => (
          <span
            key={i}
            className={[ADDRESS.test(line) ? "line address" : i === 0 ? "line header" : "line", other && other[i] !== line ? "changed" : ""].join(" ").trim()}
          >
            {line.split(LABEL).map((part, j) => (LABEL.test(part) ? <strong key={j}>{part}</strong> : part))}
            {i < all.length - 1 ? "\n" : ""}
          </span>
        ))}
      </pre>
    </figure>
  );
}
