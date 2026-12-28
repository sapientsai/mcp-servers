export type OuraErrorKind = "network" | "http" | "parse" | "config" | "auth"

export type OuraError = {
  readonly kind: OuraErrorKind
  readonly message: string
  readonly status?: number
  readonly detail?: unknown
}
