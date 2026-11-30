import { UserError } from "fastmcp"
import type { Either } from "functype/either"

import { LoopId } from "../brands"
import { formatLoopDetail, formatLoopList } from "../utils/formatters"
import { withClient } from "./with-client"

export const listLoops = (): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.listLoops()
    return result
      .mapLeft((error) => new UserError(`Failed to list loops: ${error.message}`))
      .map((loops) => formatLoopList(loops))
  })

export const getLoop = (params: { loop_id: string }): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.getLoop(LoopId(params.loop_id))
    return result
      .mapLeft((error) => new UserError(`Failed to get loop ${params.loop_id}: ${error.message}`))
      .map((loop) => formatLoopDetail(loop))
  })
