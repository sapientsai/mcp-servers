import { UserError } from "fastmcp"
import type { Either } from "functype/either"
import { Left } from "functype/either"

import type { DakboardClient } from "../client/dakboard-client"
import { getDakboardClient } from "../client/dakboard-client"

export const withClient = <T>(
  f: (client: DakboardClient) => Promise<Either<UserError, T>>,
): Promise<Either<UserError, T>> =>
  getDakboardClient().fold(
    () =>
      Promise.resolve(Left<UserError, T>(new UserError("DAKboard client not initialized. Check DAKBOARD_API_KEY."))),
    (client) => f(client),
  )
