/**
 * Readable cause of a Claude API failure, for the administration portal.
 * ----------------------------------------------
 * Amazon Modern Widgets (AMW).
 *
 * @author : Ludovic Toinel <ludovic@toinel.com>
 * @src : https://github.com/ltoinel/amw
 */

import { z } from "zod";

const MAX_LENGTH = 200;

// APIError.error is the JSON body of the answer: {"type":"error","error":{"type":...,"message":...}}
const ApiErrorSchema = z.object({ status: z.number(), error: z.object({ error: z.object({ message: z.string() }) }) });

/** The sentence of the API ("Your credit balance is too low...") rather than the whole JSON body. */
export function describeClaudeError(error: unknown): string {
  const api = ApiErrorSchema.safeParse(error);
  if (api.success) {
    return `HTTP ${api.data.status}: ${api.data.error.error.message}`.slice(0, MAX_LENGTH);
  }
  return (error instanceof Error ? error.message : String(error)).slice(0, MAX_LENGTH);
}
