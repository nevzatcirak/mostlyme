import type { ContentfulStatusCode } from "hono/utils/http-status";

/** An expected failure. `code` is translated by the web app; `message` goes to the server log only. */
export class Problem extends Error {
  constructor(readonly status: ContentfulStatusCode, readonly code: string, message: string = code) {
    super(message);
  }
}
