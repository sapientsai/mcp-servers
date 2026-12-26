import { Try } from "functype"

/** What an error response says: its JSON, else its text, else undefined. Never rejects. */
export const safeBody = async (res: Response): Promise<unknown> => {
  const json = await Try.async<unknown>(() => res.json())
  return json.foldAsync<unknown>(
    async () => (await Try.async<unknown>(() => res.text())).getOrElse(() => undefined),
    (body) => Promise.resolve(body),
  )
}
