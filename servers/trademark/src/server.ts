import server from "./index.js"

const port = process.env.PORT ? parseInt(process.env.PORT) : 3000

// The HTTP transport: MCP at /mcp, and somamcp's health check at /health.
server
  .start({ transportType: "httpStream", httpStream: { port } })
  .then(() => {
    console.error(`Trademark MCP Server running on http://localhost:${port}`)
    console.error(`Health check: http://localhost:${port}/health`)
    console.error(`MCP endpoint: http://localhost:${port}/mcp`)
  })
  .catch((error: unknown) => {
    console.error("[trademark-mcp-server] failed to start:", error)
    process.exit(1)
  })
