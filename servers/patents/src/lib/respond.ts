import { tryCatchAsync } from "functype"

import { handleApiError } from "./errors"

/**
 * Runs a tool and gives its answer, or an explanation of what went wrong.
 *
 * Clients reject on failure, because `withRetry` retries on a rejection. This is where a
 * rejection becomes text the caller can act on. A throw before the first await counts too.
 */
export const respond = async <T>(
  run: () => Promise<T>,
  explain: (error: unknown) => string = handleApiError,
): Promise<T | string> =>
  (await tryCatchAsync<string, T>(async () => run(), explain)).fold<T | string>(
    (e) => e,
    (v) => v,
  )
