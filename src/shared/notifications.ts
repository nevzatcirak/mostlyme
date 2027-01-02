import { z } from "./zod.js";

/** Where the owner hears about activity. Both are optional and off until switched on. */
export const NOTIFY_CHANNELS = ["email", "telegram"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

/** One plain address. No name, no list, no quotes, so a value can never add a recipient or a header. */
export const ADDRESS = /^[\w.+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*$/;
const address = z.union([z.literal(""), z.string().trim().max(254).regex(ADDRESS)]);
const HOST = /^[A-Za-z0-9.:[\]-]+$/;

export const EmailChannel = z.strictObject({
  enabled: z.boolean(),
  host: z.union([z.literal(""), z.string().trim().max(253).regex(HOST)]),
  port: z.number().int().min(1).max(65535),
  user: z.string().trim().max(200).regex(/^[^\r\n\0]*$/),
  from: address,
  to: address,
});
export const TelegramChannel = z.strictObject({
  enabled: z.boolean(),
  chatId: z.union([z.literal(""), z.string().trim().regex(/^(-?\d{1,20}|@[A-Za-z]\w{3,31})$/)]),
  /** Whether the owner can answer requests from there. */
  replies: z.boolean().default(false),
});
/** A chat with one person has the number of that person. Groups are negative, channels have a name. */
export const PRIVATE_CHAT = /^\d{1,20}$/;
export type TelegramChat = { id: string; name: string };
export const timeZone = z.string().trim().min(1).max(60).refine((v) => {
  try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; }
});
export const Schedule = z.strictObject({
  /** `instant`: one message per new conversation. `digest`: one message a day. */
  when: z.enum(["instant", "digest"]),
  hour: z.number().int().min(0).max(23),
  timeZone,
  /** `known`: only visitors who are signed in or invited. */
  who: z.enum(["everyone", "known"]),
  /** Of the messages to the owner. Without one, the assistant's own. */
  language: z.enum(["en", "tr"]).nullable().optional(),
});

export const Notifications = z.strictObject({ email: EmailChannel, telegram: TelegramChannel, ...Schedule.shape });
export type Notifications = z.infer<typeof Notifications>;

export const defaultNotifications: Notifications = {
  email: { enabled: false, host: "", port: 587, user: "", from: "", to: "" },
  telegram: { enabled: false, chatId: "", replies: false },
  when: "instant", hour: 8, timeZone: "UTC", who: "everyone",
};

/** Sent to the API. Missing parts stay as they are. Secrets go in, and never come back. */
export const NotificationsUpdate = z.strictObject({
  email: EmailChannel.optional(),
  telegram: TelegramChannel.optional(),
  schedule: Schedule.optional(),
  smtpPassword: z.string().min(1).max(1000).nullable().optional(),
  telegramToken: z.string().trim().regex(/^\d{3,16}:[\w-]{20,80}$/).nullable().optional(),
});
export type NotificationsUpdate = z.infer<typeof NotificationsUpdate>;

export type Delivery = {
  id: string; channel: NotifyChannel; kind: "event" | "burst" | "digest";
  state: "pending" | "sending" | "sent" | "failed"; attempts: number;
  at: string; next: string | null;
  /** An error code, translated by the web app. Never free text from a server. */
  error: string | null;
};
export type NotificationsState = { config: Notifications; smtpPassword: boolean; telegramToken: boolean; recent: Delivery[] };
