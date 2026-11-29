import { useState } from "react";
import { Icon } from "./Icon.tsx";

export function Copy({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={label ? "small" : "small icon-btn"}
      aria-label={label ?? "Copy"}
      title={done ? "Copied" : "Copy"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          setDone(false);
        }
      }}
    >
      <Icon name={done ? "check" : "copy"} size={14} strokeWidth={2} />
      {label && (done ? "Copied" : label)}
    </button>
  );
}
