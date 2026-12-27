#!/usr/bin/env node

declare const __VERSION__: string

process.env.TRANSPORT_TYPE ??= "stdio"

const args = process.argv.slice(2)

if (args.includes("--version") || args.includes("-v")) {
  console.log(__VERSION__)
  process.exit(0)
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(`
Dokploy MCP Server v${__VERSION__}

Usage: dokploy-mcp-server [options]

Options:
  -v, --version        Show version number
  -h, --help           Show help

Environment Variables:
  DOKPLOY_URL           Dokploy instance URL (required, e.g., https://dokploy.example.com)
  DOKPLOY_API_KEY       API key for authentication (required)
  TRANSPORT_TYPE        Transport mode: stdio (default) or httpStream
  PORT                  HTTP port when using httpStream (default: 3000)
  HOST                  HTTP host when using httpStream (default: 127.0.0.1)
  MCP_HTTP_TOKEN        Token HTTP clients must send (default: a new one, printed at every start)
  HTTP_ALLOWED_ORIGINS  Web origins whose pages may call the HTTP server (default: none)
  HTTP_ALLOWED_HOSTS    Host names the HTTP server answers to
  HTTP_ALLOW_UNAUTHENTICATED  true turns the token off (not recommended)

For more information, visit: https://github.com/sapientsai/mcp-servers
`)
  process.exit(0)
}

async function main() {
  await import("./index.js")
}

main().catch((error: unknown) => {
  console.error("[Error] Failed to start server:", error)
  process.exit(1)
})
