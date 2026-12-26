// Cloudflare Workers entry point.
//
// Imports `somamcp`, never `somamcp/node`. The main entry uses web-standard APIs
// only; `somamcp/node` adds the port listener and stdio, which would break the
// Workers bundle. The tools are the same registration the Node entry uses.

import type { Option } from "functype"
import { None, Ref, Some } from "functype"
import { createServer, getRequestHeader } from "somamcp"

import { INSTRUCTIONS, registerTemporalTools, SERVER_NAME, SERVER_VERSION } from "./index.js"

type Env = {
  /** Optional bearer token. When unset, the MCP endpoint is public. */
  MCP_AUTH_TOKEN?: string
  /**
   * Build provenance, forwarded by scripts/deploy.mjs at deploy time — Workers
   * Builds' own variables are build-only and invisible at runtime. Surfaced by
   * the `info` tool and /info so you can tell what is actually deployed.
   */
  BUILD_DATE?: string
  ENVIRONMENT?: string
  GIT_BRANCH?: string
  GIT_COMMIT?: string
}

/**
 * Built once per isolate, on first request.
 *
 * Workers forbids network I/O at module scope and Hono seals its router after
 * the first request, so the server is constructed lazily and then reused for
 * every subsequent request the isolate handles.
 */
const instance = Ref<Option<ReturnType<typeof createServer>>>(None())

const build = (env: Env): ReturnType<typeof createServer> => {
  const token = env.MCP_AUTH_TOKEN

  const server = createServer({
    // Workers has no process.env, so build info comes from the binding.
    build: {
      branch: env.GIT_BRANCH,
      commit: env.GIT_COMMIT,
      date: env.BUILD_DATE,
      environment: env.ENVIRONMENT,
    },
    instructions: INSTRUCTIONS,
    name: SERVER_NAME,
    // Bind a token to gate the MCP endpoint and the protected artifacts.
    // Without one the server is intentionally public — fine for a clock.
    ...(token === undefined
      ? {}
      : {
          authenticate: (request: Request | undefined) =>
            getRequestHeader(request, "authorization") === `Bearer ${token}`
              ? Promise.resolve({ user: "mcp-client" })
              : Promise.reject(new Error("unauthorized")),
        }),
    version: SERVER_VERSION,
  })

  registerTemporalTools(server)
  return server
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> => {
    const server = instance.get().getOrElse(() => build(env))
    instance.set(Some(server))
    return server.fetch(request)
  },
}
