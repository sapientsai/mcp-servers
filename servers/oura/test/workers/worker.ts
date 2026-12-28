// A Worker built from the Workers-safe entry, as a hosted deployment would build it: each caller's
// token comes from a header and is used for that one call.
import { createServer, getRequestHeader } from "somamcp"

// Only what `oura-ring-mcp-server/tools` exports, so this is the Worker a consumer can build.
import { createStaticTokenProvider, registerOuraTools, VERSION } from "../../src/register"

type Session = { token?: string }

const server = createServer<Session>({
  authenticate: (request) => Promise.resolve({ token: getRequestHeader(request, "x-oura-token") }),
  enableDashboard: false,
  name: "oura-worker",
  version: VERSION,
})

registerOuraTools(server, {
  tokenProvider: (session) => createStaticTokenProvider(session?.token ?? "none", "Send another X-Oura-Token."),
})

export default { fetch: (request: Request) => server.fetch(request) }
