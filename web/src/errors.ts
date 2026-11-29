/** A readable message for any error: QoreX's, viem's or a plain one. */
import { QorexError } from "@seesign/kit";

export function errorText(err: unknown): string {
  if (err instanceof QorexError) return err.message;
  if (err && typeof err === "object" && "shortMessage" in err) return String((err as { shortMessage: string }).shortMessage);
  return err instanceof Error ? err.message : String(err);
}
