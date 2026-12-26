import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { None, Option, Ref, Some, Try } from "functype"

import { config } from "../lib/config"

/** Strict v4 UUID — the only shape a resource id may take. */
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** Whether `name` is one `put` writes (`{uuid}.{ext}`). The directory may hold other people's files. */
const isStoredName = (name: string): boolean => UUID_V4.test(name.slice(0, 36)) && name[36] === "."

export type FileStore = {
  /** TTL the store enforces, in seconds — surfaced so callers can report `expiresInSeconds`. */
  readonly ttlSeconds: number
  /** Writes `{id}.{ext}` and returns the generated UUID. */
  put(buf: Buffer, ext: string): { id: string }
  /** Path for `id` if a file exists and is within TTL; otherwise unlinks-if-stale and returns None. */
  getPath(id: string): Option<string>
  /** Unlinks every stored file older than TTL; files with other names are left alone. */
  sweep(): void
  /** Starts a single unref'd background sweep; idempotent across calls. */
  startSweep(): void
}

export type FileStoreOptions = {
  readonly dir: string
  readonly ttlSeconds: number
}

export const createFileStore = ({ dir, ttlSeconds }: FileStoreOptions): FileStore => {
  const ttlMs = ttlSeconds * 1000

  const ensureDir = (): void => {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  }

  const isExpired = (path: string): boolean => Date.now() - statSync(path).mtimeMs > ttlMs

  ensureDir()

  const sweepStarted = Ref(false)

  const sweep = (): void => {
    if (!existsSync(dir)) return
    readdirSync(dir)
      .filter(isStoredName)
      .map((name) => join(dir, name))
      .forEach((path) => {
        // A failure means the file was removed concurrently (read/sweep race) — nothing to clean up.
        void Try(() => {
          if (isExpired(path)) unlinkSync(path)
        })
      })
  }

  return {
    ttlSeconds,

    put(buf, ext) {
      ensureDir()
      const id = randomUUID()
      writeFileSync(join(dir, `${id}.${ext}`), buf)
      return { id }
    },

    getPath(id) {
      if (!UUID_V4.test(id) || !existsSync(dir)) return None()
      return Option(readdirSync(dir).find((name) => name.startsWith(`${id}.`)))
        .map((name) => join(dir, name))
        .flatMap((path) => {
          if (!isExpired(path)) return Some(path)
          unlinkSync(path)
          return None<string>()
        })
    },

    sweep,

    startSweep() {
      if (!sweepStarted.compareAndSet(false, true)) return
      // unref so the interval never keeps the process alive (stdio transport, tests).
      setInterval(sweep, ttlMs).unref()
    },
  }
}

/** Default store wired to env-derived config; the deployed server's transient PDF cache. */
export const resourceStore = createFileStore({
  dir: config.resourceDir,
  ttlSeconds: config.resourceTtlSeconds,
})
