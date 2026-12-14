#!/usr/bin/env node

import server from "./index.js"

// The stdio transport, for MCP clients that start the server themselves.
server.start({ transportType: "stdio" }).catch((error: unknown) => {
  console.error("[trademark-mcp-server] failed to start:", error)
  process.exit(1)
})

process.on("SIGINT", () => {
  console.error("Received SIGINT, shutting down gracefully...")
  process.exit(0)
})

process.on("SIGTERM", () => {
  console.error("Received SIGTERM, shutting down gracefully...")
  process.exit(0)
})
