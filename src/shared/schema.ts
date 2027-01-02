import { z } from "./zod.js";
import type { Link } from "./links.js";
import { ADDRESS, defaultNotifications, Notifications, timeZone } from "./notifications.js";


export const LOCALES = ["en", "tr"] as const;
export const LOGIN_PROVIDERS = ["github", "google"] as const;
export type LoginProvider = (typeof LOGIN_PROVIDERS)[number];
export const DEFAULT_ASSISTANT_NAME = "Mostly Me";
export const MAX_ASSISTANT_NAME = 40;
/** The name suggested for somebody's assistant: "Mostly Ada". */
export const suggestedName = (person: string) => { const first = person.trim().split(/\s+/)[0]; return first ? [...`Mostly ${first}`].slice(0, MAX_ASSISTANT_NAME).join("") : DEFAULT_ASSISTANT_NAME; };

export const PROVIDERS = {
  anthropic: { label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", needsKey: true },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", needsKey: true },
  google: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", needsKey: true },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", needsKey: true },
  ollama: { label: "Ollama", baseUrl: "http://localhost:11434/v1", needsKey: false },
  custom: { label: "OpenAI-compatible", baseUrl: "", needsKey: false },
} as const;
export type ProviderId = keyof typeof PROVIDERS;
export const PROVIDER_IDS = Object.keys(PROVIDERS) as [ProviderId, ...ProviderId[]];
/** Only these run at an address the owner chooses. */
export const hasEditableUrl = (id: ProviderId) => id === "ollama" || id === "custom";

export const Assistant = z.strictObject({
  name: z.string().trim().min(1).max(40),
  /** Whom it speaks for, as visitors read it on the page. Empty until the owner fills it in. */
  person: z.string().trim().max(80).default(""),
  locale: z.enum(LOCALES),
  tone: z.enum(["professional", "friendly", "playful"]),
});
export type Assistant = z.infer<typeof Assistant>;

const topics = z.array(z.string().trim().min(1).max(80)).max(30);
export const Rules = z.strictObject({
  allowedTopics: topics,
  blockedTopics: topics,
  instructions: z.string().trim().max(2000),
});
export type Rules = z.infer<typeof Rules>;

export const ModelRef = z.strictObject({
  provider: z.enum(PROVIDER_IDS),
  model: z.string().trim().min(1).max(200),
});
export type ModelRef = z.infer<typeof ModelRef>;
/** Empty roles fall back to `main`. */
export const Models = z.strictObject({
  main: ModelRef.nullable(),
  fast: ModelRef.nullable(),
  fallback: ModelRef.nullable(),
});
export type Models = z.infer<typeof Models>;
export const MODEL_ROLES = ["main", "fast", "fallback"] as const;

export const Limits = z.strictObject({
  dailyTokens: z.number().int().min(1000).max(1_000_000_000),
  dailyMessagesPerVisitor: z.number().int().min(1).max(10_000),
  modelCallsPerTurn: z.number().int().min(1).max(25),
});
export type Limits = z.infer<typeof Limits>;

/** What the outside world gets. Everything is off until the owner turns it on. */
export const Sharing = z.strictObject({
  chat: z.boolean(),
  mcp: z.boolean(),
  /** Who may talk to the assistant once it is open. */
  chatFor: z.enum(["everyone", "known"]).default("everyone"),
  /** Whether visitors may ask for a meeting or leave a message. */
  requests: z.boolean().default(true),
  /** Whether the assistant opens a page a visitor gives the address of, such as a job ad. */
  pages: z.boolean().default(true),
  contact: z.string().trim().max(200),
  contactVisibility: z.enum(["hidden", "public", "known", "invited"]),
});
export type Sharing = z.infer<typeof Sharing>;

export const Onboarding = z.strictObject({ done: z.boolean() });

/** How long conversations are kept. `null` keeps them until the owner deletes them. */
export const Retention = z.strictObject({ days: z.number().int().min(1).max(3650).nullable() });
export type Retention = z.infer<typeof Retention>;

/** How often sources that live elsewhere are read again. Off until the owner chooses, because new things cost model calls. */
export const REFRESH_HOURS = { day: 24, week: 24 * 7, month: 24 * 30 } as const;
export const RefreshPlan = z.strictObject({ every: z.enum(["off", "day", "week", "month"]) });
export type RefreshPlan = z.infer<typeof RefreshPlan>;

export const settingSchemas = { refresh: RefreshPlan, assistant: Assistant, rules: Rules, models: Models, limits: Limits, sharing: Sharing, onboarding: Onboarding, retention: Retention, notifications: Notifications };
export type SettingKey = keyof typeof settingSchemas;
export type Settings = { [K in SettingKey]: z.infer<(typeof settingSchemas)[K]> };

export const defaultSettings: Settings = {
  assistant: { name: DEFAULT_ASSISTANT_NAME, person: "", locale: "en", tone: "professional" },
  rules: { allowedTopics: [], blockedTopics: [], instructions: "" },
  models: { main: null, fast: null, fallback: null },
  limits: { dailyTokens: 200_000, dailyMessagesPerVisitor: 30, modelCallsPerTurn: 6 },
  sharing: { chat: false, mcp: false, chatFor: "everyone", requests: true, pages: true, contact: "", contactVisibility: "hidden" },
  onboarding: { done: false },
  refresh: { every: "off" },
  retention: { days: 90 },
  notifications: defaultNotifications,
};

/** Who may learn anything that comes from a repository. */
export const VISIBILITIES = ["hidden", "public", "known", "invited"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export type ProviderState = { id: ProviderId; baseUrl: string; hasKey: boolean };
export type Repo = {
  id: string; fullName: string; description: string | null; private: boolean;
  url: string; visibility: Visibility;
};
export type Installation = { id: string; account: string; trusted: boolean; /** Owns the GitHub App. */ owner: boolean };
export const AUDIT_PAGE = 50;
export type AuditEntry = { id: string; at: string; actor: string; action: string; detail: Record<string, unknown> };
export const REQUESTS_PAGE = 200;
const line = (max: number) => z.string().trim().max(max);
const draft = { kind: z.enum(["meeting", "message"]), name: line(80), email: line(254), time: line(200), message: line(1000) };
export const RequestDraft = z.strictObject(draft);
export type RequestDraft = z.infer<typeof RequestDraft>;
export const RequestInput = z.strictObject({
  ...draft, conversation: z.uuid(), name: draft.name.min(1), email: draft.email.regex(ADDRESS), message: draft.message.min(1),
  /** The language the visitor reads the page in, for the answer. */
  locale: z.enum(LOCALES),
});
export type RequestInput = z.infer<typeof RequestInput>;
export const Meeting = z.strictObject({ start: z.iso.datetime(), minutes: z.number().int().min(5).max(480), place: line(300), zone: timeZone });
export type Meeting = z.infer<typeof Meeting>;
export const RequestAnswer = z.strictObject({ status: z.enum(["accepted", "declined", "done"]), reply: line(500), /** When the owner agreed to a time. */ meeting: Meeting.nullable().default(null) });
export type RequestAnswer = z.infer<typeof RequestAnswer>;
export type RequestStatus = "new" | RequestAnswer["status"];
/** What the visitor sees of it afterwards. */
export type SentRequest = { id: string; kind: RequestDraft["kind"]; time: string; status: RequestStatus; reply: string; meeting: Meeting | null };
export type VisitorRequest = RequestDraft & { id: string; conversation: string; status: RequestStatus; reply: string; meeting: Meeting | null; /** Whether the answer went out by email. `off` when no mail server is set up. */ mail: "none" | "sent" | "failed" | "off"; at: string; /** Whether the owner has opened it. */ read: boolean; access: "public" | "known" | "invited" };
/** What an app that wants access shows of itself. `known`: it sends people back to an address we know. */
export type ConnectRequest = { name: string; host: string; local: boolean; known: boolean };
export type AccessKey = { id: string; label: string; /** Connected by signing in, without a key. */ app: boolean; createdAt: string; lastUsedAt: string | null };
export type ChatState = { id: string; messages: ChatMessage[]; requests: SentRequest[] };

export type Status = {
  /** Open requests the owner has not read. Zero for everybody else. */
  newRequests: number;
  /** Whether this address has the dashboard. False on the public address when the two are separate. */
  dashboard: boolean;
  /** Where visitors reach the assistant. */
  publicUrl: string;
  assistant: Assistant;
  claimed: boolean;
  session: "none" | "setup" | "owner";
  owner: { label: string; provider: LoginProvider } | null;
  /** Sign-in methods that work right now. Once claimed, only the owner's. */
  logins: LoginProvider[];
  githubApp: { slug: string } | null;
  onboardingDone: boolean;
  /** What somebody who is not the owner can do here. */
  visitor: { /** Where else to find the owner, as far as this visitor may see it. */ links: Link[]; /** Posts the assistant may point to, so that their addresses can be opened. */ posts: Link[]; chat: boolean; access: "public" | "known" | "invited"; label: string | null; logins: LoginProvider[]; /** Whether this visitor may see how to reach the owner. */ contact: boolean; /** Signing in is needed to ask at all, or would show more. */ signIn: "none" | "more" | "required"; /** Days conversations are kept, or null for no end. */ retentionDays: number | null };
};

// ---- Knowledge ----

export { CORE_ENTITY_TYPES, CORE_RELATIONS, type EntityType, type Relation } from "./ontology.js";
export type FactStatus = "proposed" | "approved" | "rejected";
export type KnowledgeSource = {
  id: string; kind: "document" | "repo" | "article"; title: string; url: string | null;
  status: "reading" | "ready" | "failed"; error: string | null; found: number; dropped: number;
};
export type KnowledgeEntity = { id: string; type: string; name: string; owner: boolean; status: FactStatus; visibility: Visibility; /** Taken off the map by the owner. It can be brought back. */ removed: boolean };
export type KnowledgeFact = {
  id: string; subjectId: string; subject: string; relation: string; objectId: string | null; object: string | null; value: string | null;
  started: string | null; ended: string | null; confidence: number; status: FactStatus;
  visibility: Visibility;
  /** Who really sees it, once the repositories and entries it depends on are taken into account. */
  effective: Visibility;
  evidence: { title: string; url: string | null; quote: string }[];
};
export type OntologyProposal = { kind: "entity" | "relation"; name: string };
/** A source that lives elsewhere and can be read again. */
export type Feed = { id: string; kind: "medium" | "github" | "instagram"; title: string; lastAt: string | null; /** What was new or different then. */ changed: number | null; error: string | null };
/** An entry that seems to belong under another type. */
export type TypeChange = { id: string; name: string; from: string; to: string };
export type ProfileLink = Link & { id: string; visibility: Visibility; posts: Visibility; stats: Visibility; account: ConnectedAccount | null };
/** An account that is read with the owner's token. The numbers are null until they were read, or when Instagram does not give them. */
export type ConnectedAccount = { username?: string; name?: string; followers?: number | null; posts?: number | null; monthViews?: number | null; monthReach?: number | null; /** Whether the token may read comments. */ comments?: boolean; /** Whether the token may read views and reach. */ insights: boolean; readAt: string | null; error: string | null };
export type Knowledge = { links: ProfileLink[]; sources: KnowledgeSource[]; proposals: OntologyProposal[]; entities: KnowledgeEntity[]; facts: KnowledgeFact[] };
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

// ---- Chat ----

/** Long enough for a job description. */
export const MAX_MESSAGE = 8000;
export type Evidence =
  | { basis: "linked"; sources: { title: string; url: string; quote: string }[] }
  | { basis: "private_source" }
  /** The owner said so. `sources` are places where they said it, such as an article of their own. */
  | { basis: "self_declared"; sources?: { title: string; url: string; quote: string }[] };
export type Statement = {
  /** Cited in answers as [f12]. */
  id: string; subject: string; relation: string; object?: string; detail?: string; from?: string; to?: string; evidence: Evidence;
  /** What the two ends are, for drawing. */
  subjectType?: string; objectType?: string;
};
/** Sent one per line while an answer is written. `text` is appended; `facts` lists what the answer cited. */
export type ChatEvent =
  | { type: "start"; conversation: string }
  | { type: "looking"; tool: string }
  | { type: "text"; text: string }
  /** The visitor wants something from the owner. The form is drawn from this, and only the visitor can send it. */
  | { type: "request"; draft: RequestDraft }
  /** A job ad could not be read, so the visitor gets a box to paste its text into. */
  | { type: "paste" }
  /** What was said so far led to a search, so the answer starts over. */
  | { type: "redo" }
  | { type: "facts"; facts: Statement[] }
  | { type: "done" }
  | { type: "error"; error: string };
export type ChatMessage = { role: "visitor" | "assistant"; content: string; facts: Statement[] };
export type Invite = { id: string; label: string; expiresAt: string; lastUsedAt: string | null };

// ---- Conversations, as the owner reads them ----

export const CHANCES = ["job", "client", "collaboration", "talk", "press", "other"] as const;
/** Something a conversation could lead to, and what the owner could do next. */
export type Chance = { kind: (typeof CHANCES)[number]; what: string; next: string };
export const ODDS = ["private", "tricks", "abuse", "spam"] as const;
export type Odd = (typeof ODDS)[number];
type Line = { conversation: string; who: string | null; at: string };
export type Today = {
  days: number;
  conversations: { now: number; before: number };
  /** Of those, how many were signed in or invited. */
  known: number;
  /** Conversations that have not been looked at yet. */
  waiting: number;
  requests: number;
  topics: { name: string; count: number; before: number }[];
  gaps: { id: string; question: string; conversation: string; count: number; at: string }[];
  chances: (Line & Chance)[];
  odd: (Line & { kind: Odd })[];
  rush: { now: number; usual: number } | null;
};
export const CONVERSATIONS_PAGE = 20;
export type Access = "public" | "known" | "invited";
export type ConversationRow = {
  id: string;
  /** An account or an invitation has a label; an anonymous visitor has none. */
  who: { kind: "account" | "invitation" | "anonymous"; label: string | null };
  access: Access;
  startedAt: string;
  updatedAt: string;
  messages: number;
  starred: boolean;
  /** Whether the owner has opened it since the last message. */
  read: boolean;
  /** Plain text, or null while there is none yet. */
  summary: string | null;
};
export const CONVERSATION_FILTERS = ["starred", "unread"] as const;
export type ConversationFilter = (typeof CONVERSATION_FILTERS)[number];
export const ConversationAction = z.strictObject({ ids: z.array(z.uuid()).min(1).max(500), action: z.enum(["star", "unstar", "read", "unread", "delete"]), /** With "read": the time of the last message that was shown. */ until: z.iso.datetime().optional() });
export type ConversationAction = z.infer<typeof ConversationAction>;
export type ConversationPage = { items: ConversationRow[]; next: string | null };
export type ConversationDetail = ConversationRow & { thread: (ChatMessage & { at: string; how?: Answered })[] };
export const TRACE_ROLES = ["small", "main", "backup", "tool"] as const;
export type TraceRole = (typeof TRACE_ROLES)[number];
/** How an answer came about, for the owner. `facts` counts what a tool found, and `firstMs` is when the words began. */
export type Answered = {
  version: string; outcome: "ok" | "limit" | "stopped" | "error"; ms: number; firstMs: number | null;
  steps: { kind: TraceRole; name: string; ms: number; tokens: number | null; facts: number; error: string | null }[];
};
