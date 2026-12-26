import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OAuthAuth } from "../src/config"
import { runLogin } from "../src/login"
import { createOAuthTokenProvider } from "../src/oura/auth"

const NOW = 1_000_000

const tokenResponse = () => Response.json({ access_token: "access-1", refresh_token: "refresh-2", expires_in: 3600 })

let dir: string
let auth: OAuthAuth

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "oura-"))
  auth = {
    mode: "oauth",
    clientId: "cid",
    clientSecret: "secret",
    tokenUrl: "https://api.ouraring.com/oauth/token",
    authorizeUrl: "https://cloud.ouraring.com/oauth/authorize",
    redirectUri: "http://localhost:8080/callback",
    scopes: "daily",
    tokenStorePath: join(dir, "nested", "tokens.json"),
  }
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const outcome = async (fetchFn: typeof fetch) =>
  (await createOAuthTokenProvider(auth, { fetchFn, now: () => NOW }).getToken()).fold(
    (error) => ({ error: error.kind, message: error.message }),
    (token) => ({ token }),
  )

describe("the token file", () => {
  const seed = (contents: string) => {
    auth = { ...auth, tokenStorePath: join(dir, "tokens.json") }
    writeFileSync(auth.tokenStorePath, contents)
  }

  it("asks for a login when there is no file", async () => {
    const fetchFn = vi.fn()
    expect(await outcome(fetchFn)).toMatchObject({ error: "auth", message: expect.stringContaining("login") })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it.each(["", "not json", "null", "[]", '{"accessToken":"a","refreshToken":"r"}', '{"accessToken":1}'])(
    "treats %j as no tokens",
    async (contents) => {
      seed(contents)
      expect(await outcome(vi.fn())).toMatchObject({ error: "auth", message: expect.stringContaining("login") })
    },
  )

  it("asks for a login when the file holds an empty refresh token", async () => {
    seed(JSON.stringify({ accessToken: "a", refreshToken: "", expiresAt: 0 }))
    const fetchFn = vi.fn()
    expect(await outcome(fetchFn)).toMatchObject({ error: "auth", message: expect.stringContaining("login") })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it("asks for a login when the path can't be read", async () => {
    auth = { ...auth, tokenStorePath: dir }
    expect(await outcome(vi.fn())).toMatchObject({ error: "auth", message: expect.stringContaining("login") })
  })

  it("keeps the rotated tokens", async () => {
    seed(JSON.stringify({ accessToken: "old", refreshToken: "refresh-1", expiresAt: 0 }))
    expect(await outcome(vi.fn().mockResolvedValue(tokenResponse()))).toEqual({ token: "access-1" })
    expect(JSON.parse(readFileSync(auth.tokenStorePath, "utf8"))).toEqual({
      accessToken: "access-1",
      refreshToken: "refresh-2",
      expiresAt: NOW + 3_600_000,
    })
  })

  it("hands out no token it failed to save, and refreshes again next time", async () => {
    seed(JSON.stringify({ accessToken: "old", refreshToken: "refresh-1", expiresAt: 0 }))
    const writeStore = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(undefined)
    const fetchFn = vi.fn(async () => tokenResponse())
    const provider = createOAuthTokenProvider(auth, { fetchFn, now: () => NOW, writeStore })

    const first = await provider.getToken()
    expect(first.fold((error) => error.message, String)).toContain("disk full")
    expect((await provider.getToken()).fold((error) => error.message, String)).toBe("access-1")
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it("reports a refresh that never got an answer, or got a useless one", async () => {
    seed(JSON.stringify({ accessToken: "old", refreshToken: "refresh-1", expiresAt: 0 }))
    expect(await outcome(vi.fn().mockRejectedValue(new Error("offline")))).toEqual({
      error: "network",
      message: "Oura token request failed: offline",
    })
    expect(await outcome(vi.fn().mockResolvedValue(new Response("<html>")))).toMatchObject({ error: "parse" })
    expect(await outcome(vi.fn().mockResolvedValue(Response.json({ access_token: "a" })))).toEqual({
      error: "auth",
      message: "Oura token response was missing access_token or refresh_token.",
    })
  })
})

describe("runLogin", () => {
  const freePort = () =>
    new Promise<number>((resolve) => {
      const probe = createServer().listen(0, () => {
        const { port } = probe.address() as AddressInfo
        probe.close(() => resolve(port))
      })
    })

  /** Signs in as a browser would, with `answer` making the callback's query from the state it was given. */
  const login = async (answer: (state: string) => Record<string, string>, fetchFn: typeof fetch = vi.fn()) => {
    auth = { ...auth, redirectUri: `http://localhost:${await freePort()}/callback` }
    const statuses: number[] = []
    const result = await runLogin(auth, {
      fetchFn,
      log: () => {},
      now: () => NOW,
      open: (url) => {
        const state = new URL(url).searchParams.get("state") ?? ""
        void fetch(`${auth.redirectUri}?${new URLSearchParams(answer(state))}`).then((res) => statuses.push(res.status))
      },
    })
    await vi.waitFor(() => expect(statuses).toHaveLength(1))
    return {
      result: result.fold(
        (error) => error.message,
        (tokens) => tokens.accessToken,
      ),
      status: statuses[0],
    }
  }

  it("exchanges the code and saves the tokens for their owner alone", async () => {
    const fetchFn = vi.fn().mockResolvedValue(tokenResponse())
    expect(await login((state) => ({ code: "c", state }), fetchFn)).toEqual({ result: "access-1", status: 200 })
    expect(JSON.parse(readFileSync(auth.tokenStorePath, "utf8")).refreshToken).toBe("refresh-2")
    expect(statSync(auth.tokenStorePath).mode & 0o777).toBe(0o600)
  })

  it("refuses another state, a missing code and a denial, and saves nothing", async () => {
    expect(await login(() => ({ code: "c", state: "forged" }))).toMatchObject({
      result: expect.stringContaining("CSRF"),
      status: 400,
    })
    expect(await login((state) => ({ state }))).toMatchObject({ status: 400 })
    expect(await login((state) => ({ error: "access_denied", state }))).toEqual({
      result: "Oura authorization denied: access_denied",
      status: 400,
    })
    expect(existsSync(auth.tokenStorePath)).toBe(false)
  })
})
