import type { Context, Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import { NOTIFY_CHANNELS, NotificationsUpdate } from "../shared/notifications.js";
import type { Notifier } from "./notify.js";
import type { Actor } from "./store.js";

/** The owner's notification routes. `owner` is the same guard every other owner route uses. */
export function notifyRoutes(app: Hono<any>, notifier: Notifier, owner: MiddlewareHandler<any>, actor: (c: Context) => Promise<Actor>) {
  app.get("/api/notifications", owner, async (c) => c.json(await notifier.state()));
  app.put("/api/notifications", owner, async (c) => {
    await notifier.save(NotificationsUpdate.parse(await c.req.json().catch(() => null)), await actor(c));
    return c.json(await notifier.state());
  });
  app.get("/api/notifications/telegram/chats", owner, async (c) => c.json(await notifier.chats()));
  app.post("/api/notifications/test/:channel", owner, async (c) => {
    await notifier.test(z.enum(NOTIFY_CHANNELS).parse(c.req.param("channel")), await actor(c));
    return c.json({ ok: true });
  });
}
