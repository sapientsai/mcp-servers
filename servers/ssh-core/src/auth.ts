import type { Option } from "functype"
import { type Either, Left, Right } from "functype"
import { Fs, Path } from "functype-os"
import { type ConnectConfig } from "ssh2"

export type ResolveAuthOptions = Readonly<{
  password: Option<string>
  keyPath: Option<string>
  keyEnvVar: Option<string>
  useAgent: boolean
}>

// The path appears once. A failed open names it ("ENOENT: no such file or directory, open '/k'"), so
// that message is used alone. A failed read doesn't ("EISDIR: illegal operation on a directory,
// read"), so the path goes in front. Without a cause, fall back to the wrapped message.
const keyReadError = (path: string, err: Readonly<{ message: string; cause?: unknown }>): string => {
  if (!(err.cause instanceof Error)) return `Failed to read SSH key ${path}: ${err.message}`
  return err.cause.message.includes(path)
    ? `Failed to read SSH key: ${err.cause.message}`
    : `Failed to read SSH key ${path}: ${err.cause.message}`
}

// Auth precedence: password → key file → key from env var → ssh-agent → empty.
export const resolveAuth = async (options: ResolveAuthOptions): Promise<Either<string, Partial<ConnectConfig>>> => {
  if (options.password.isSome()) {
    return Right<string, Partial<ConnectConfig>>({ password: options.password.value })
  }
  if (options.keyPath.isSome()) {
    const keyPath = options.keyPath.value
    return Path.expand(keyPath)
      .mapLeft((err) => `Invalid SSH key path ${keyPath}: ${err.message}`)
      .flatMapAsync((expanded) =>
        Fs.readFile(expanded)
          .map((contents): Partial<ConnectConfig> => ({ privateKey: contents }))
          .mapError((err) => keyReadError(expanded, err))
          .run(),
      )
  }
  if (options.keyEnvVar.isSome()) {
    const varName = options.keyEnvVar.value
    const keyValue = process.env[varName]
    if (!keyValue) {
      return Left<string, Partial<ConnectConfig>>(`--key-env=${varName} but environment variable is not set or empty`)
    }
    return Right<string, Partial<ConnectConfig>>({ privateKey: keyValue })
  }
  if (options.useAgent) {
    const sock = process.env.SSH_AUTH_SOCK
    if (!sock) {
      return Left<string, Partial<ConnectConfig>>(
        "--agent set but SSH_AUTH_SOCK is not set; start ssh-agent or unlock your password manager's SSH agent",
      )
    }
    return Right<string, Partial<ConnectConfig>>({ agent: sock })
  }
  return Right<string, Partial<ConnectConfig>>({})
}
