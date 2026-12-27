import { createReadStream } from "node:fs"
import { Readable } from "node:stream"

import type { SomaServerInstance } from "somamcp"

import { type FileStore, resourceStore, UUID_V4 } from "./store"

const notFound = (message: string): Response => new Response(message, { status: 404 })

/**
 * Registers `GET /resources/:file`, serving transient PDFs written by `odp-download-document`.
 *
 * No token is asked for: whoever opens the link may not hold the one MCP clients send. The
 * unguessable v4 UUID, handed out only by a tool call that did have the token, is what grants
 * access, and only until the TTL ends. Strict UUID validation runs before any filesystem
 * access, so `:file` is never interpolated into a path.
 */
export const registerResourceRoutes = (server: SomaServerInstance, store: FileStore = resourceStore): void => {
  server.getApp().get("/resources/:file", (c) => {
    const file = c.req.param("file")
    if (!file.endsWith(".pdf")) return notFound("Not found")

    const id = file.slice(0, -".pdf".length)
    if (!UUID_V4.test(id)) return notFound("Not found")

    return store.getPath(id).fold(
      () => notFound("Not found or expired"),
      (path) => {
        const body = Readable.toWeb(createReadStream(path)) as unknown as ReadableStream
        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "cache-control": "private, no-store",
          },
        })
      },
    )
  })
}
