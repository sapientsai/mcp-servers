import { createHttpAccess, createServer } from "somamcp/node"

import { VERSION } from "./version"

/** Who may call the server over HTTP: a bearer token by default. stdio is never asked for one. */
export const httpAccess = createHttpAccess({ risk: "spending your USPTO, EPO and BigQuery quota" })

export const server = createServer({
  authenticate: httpAccess.authenticate,
  name: "patents-mcp-server",
  version: VERSION,
})
