import { tryCatchAsync } from "functype"

import { config } from "./config"
import { isRetryableError } from "./errors"

type RetryOptions = {
  maxRetries: number
  minWait: number
  maxWait: number
}

const defaultOptions: RetryOptions = {
  maxRetries: config.maxRetries,
  minWait: config.retryMinWait,
  maxWait: config.retryMaxWait,
}

const computeDelay = (attempt: number, minWait: number, maxWait: number): number => {
  const exponentialDelay = minWait * Math.pow(2, attempt)
  const jitter = Math.random() * minWait
  return Math.min(exponentialDelay + jitter, maxWait)
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export const withRetry = async <T>(fn: () => Promise<T>, opts?: Partial<RetryOptions>): Promise<T> => {
  const { maxRetries, minWait, maxWait } = { ...defaultOptions, ...opts }

  const attempt = async (n: number): Promise<T> => {
    const result = await tryCatchAsync<unknown, T>(
      async () => fn(),
      (error) => error,
    )
    return result.foldAsync<T>(
      async (error) => {
        // A permanent failure will not become a success on the next attempt; surface it now.
        if (n >= maxRetries || !isRetryableError(error)) return Promise.reject(error)
        await sleep(computeDelay(n, minWait, maxWait))
        return attempt(n + 1)
      },
      (value) => Promise.resolve(value),
    )
  }

  return attempt(0)
}
