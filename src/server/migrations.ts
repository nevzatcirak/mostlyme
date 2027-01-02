/** Append only. Each entry runs once, in one transaction. */
export const migrations: string[][] = [
  [
    `CREATE TABLE instance (
      id int PRIMARY KEY CHECK (id = 1),
      setup_token_hash text,
      owner_provider text CHECK (owner_provider IN ('github', 'google')),
      owner_subject text,
      owner_label text,
      claimed_at timestamptz
    )`,
    `INSERT INTO instance (id) VALUES (1)`,
    `CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE secrets (name text PRIMARY KEY, sealed text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE providers (id text PRIMARY KEY, base_url text NOT NULL)`,
    `CREATE TABLE github_app (
      id int PRIMARY KEY CHECK (id = 1),
      client_id text NOT NULL,
      slug text NOT NULL,
      account_id bigint NOT NULL
    )`,
    `CREATE TABLE google_client (id int PRIMARY KEY CHECK (id = 1), client_id text NOT NULL)`,
    `CREATE TABLE sessions (
      token_hash text PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('setup', 'owner')),
      expires_at timestamptz NOT NULL
    )`,
    `CREATE TABLE oauth_states (
      state_hash text PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('manifest', 'github', 'google')),
      verifier text,
      expires_at timestamptz NOT NULL
    )`,
    `CREATE TABLE installations (
      id bigint PRIMARY KEY,
      account_id bigint NOT NULL,
      account_login text NOT NULL,
      trusted boolean NOT NULL DEFAULT false
    )`,
    `CREATE TABLE repos (
      id bigint PRIMARY KEY,
      installation_id bigint NOT NULL REFERENCES installations(id) ON DELETE CASCADE,
      full_name text NOT NULL,
      description text,
      private boolean NOT NULL,
      url text NOT NULL,
      visibility text NOT NULL DEFAULT 'hidden' CHECK (visibility IN ('hidden', 'public', 'known', 'invited'))
    )`,
    `CREATE TABLE audit_log (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      actor text NOT NULL,
      action text NOT NULL,
      detail jsonb NOT NULL DEFAULT '{}'
    )`,
  ],
  [
    `CREATE TABLE ontology (
      kind text NOT NULL CHECK (kind IN ('entity', 'relation')),
      name text NOT NULL,
      status text NOT NULL CHECK (status IN ('core', 'proposed', 'approved', 'rejected')),
      PRIMARY KEY (kind, name)
    )`,
    `INSERT INTO ontology (kind, name, status) VALUES 
      ('entity', 'person', 'core'), ('entity', 'organization', 'core'), ('entity', 'project', 'core'), ('entity', 'skill', 'core'),
      ('entity', 'publication', 'core'), ('entity', 'certification', 'core'), ('entity', 'language', 'core'),
      ('relation', 'headline', 'core'), ('relation', 'description', 'core'), ('relation', 'located_in', 'core'), ('relation', 'link', 'core'),
      ('relation', 'works_at', 'core'), ('relation', 'studied_at', 'core'), ('relation', 'member_of', 'core'), ('relation', 'holds', 'core'),
      ('relation', 'knows', 'core'), ('relation', 'speaks', 'core'), ('relation', 'built', 'core'), ('relation', 'contributed_to', 'core'),
      ('relation', 'wrote', 'core'), ('relation', 'uses', 'core')`,
    `CREATE TABLE sources (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('document', 'repo')),
      title text NOT NULL,
      url text,
      repo_id bigint UNIQUE,
      status text NOT NULL DEFAULT 'reading' CHECK (status IN ('reading', 'ready', 'failed')),
      error text,
      found int NOT NULL DEFAULT 0,
      dropped int NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((kind = 'repo') = (repo_id IS NOT NULL))
    )`,
    `CREATE TABLE entities (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      type text NOT NULL,
      key text NOT NULL,
      name text NOT NULL,
      is_owner boolean NOT NULL DEFAULT false,
      repo_id bigint,
      status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
      visibility text NOT NULL DEFAULT 'hidden' CHECK (visibility IN ('hidden', 'public', 'known', 'invited')),
      UNIQUE (type, key)
    )`,
    `CREATE UNIQUE INDEX one_owner ON entities (is_owner) WHERE is_owner`,
    `CREATE TABLE facts (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      key text NOT NULL UNIQUE,
      subject_id bigint NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      relation text NOT NULL,
      object_id bigint REFERENCES entities(id) ON DELETE CASCADE,
      value text,
      started text,
      ended text,
      confidence real NOT NULL,
      status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
      visibility text NOT NULL DEFAULT 'hidden' CHECK (visibility IN ('hidden', 'public', 'known', 'invited')),
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK (object_id IS NOT NULL OR value IS NOT NULL)
    )`,
    `CREATE TABLE evidence (
      fact_id bigint NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
      source_id bigint NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      quote text NOT NULL,
      PRIMARY KEY (fact_id, source_id)
    )`,
    `CREATE TABLE token_usage (day date PRIMARY KEY, tokens bigint NOT NULL)`,
    // Who may see what is decided here, once, for every way of reading the graph.
    // 1 everyone, 2 signed in, 3 invited, 9 nobody.
    `CREATE FUNCTION visibility_rank(v text) RETURNS int LANGUAGE sql IMMUTABLE AS
      $$ SELECT CASE v WHEN 'public' THEN 1 WHEN 'known' THEN 2 WHEN 'invited' THEN 3 ELSE 9 END $$`,
    `CREATE VIEW repo_access AS
      SELECT r.id, CASE WHEN i.trusted THEN visibility_rank(r.visibility) ELSE 9 END AS rank
      FROM repos r JOIN installations i ON i.id = r.installation_id`,
    // A repository that is gone counts as hidden, so losing access never widens anything.
    `CREATE VIEW entity_access AS
      SELECT e.id, CASE WHEN e.status = 'approved' THEN greatest(visibility_rank(e.visibility),
        CASE WHEN e.repo_id IS NULL THEN 0 ELSE coalesce((SELECT a.rank FROM repo_access a WHERE a.id = e.repo_id), 9) END) ELSE 9 END AS rank
      FROM entities e`,
    // A fact is as restricted as the fact itself, both of its ends, and its most open source.
    `CREATE VIEW fact_access AS
      SELECT f.id, CASE WHEN f.status = 'approved' THEN greatest(visibility_rank(f.visibility), s.rank, coalesce(o.rank, 0),
        coalesce((SELECT min(CASE WHEN src.kind = 'repo' THEN coalesce(a.rank, 9) ELSE 0 END)
          FROM evidence ev JOIN sources src ON src.id = ev.source_id LEFT JOIN repo_access a ON a.id = src.repo_id
          WHERE ev.fact_id = f.id), 9)) ELSE 9 END AS rank
      FROM facts f JOIN entity_access s ON s.id = f.subject_id LEFT JOIN entity_access o ON o.id = f.object_id`,
  ],
  [
    // A changed end date is a new fact to review, so it is part of what identifies a fact.
    `UPDATE facts SET key = left(key, -1) || ',' || coalesce(to_json(ended)::text, 'null') || ']'`,
  ],
  [
    // GitHub lets only the owner sign in through a private App.
    `ALTER TABLE github_app ADD COLUMN public boolean NOT NULL DEFAULT false`,
    `ALTER TABLE oauth_states ADD COLUMN visitor boolean NOT NULL DEFAULT false`,
    `CREATE TABLE invites (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      token_hash text NOT NULL UNIQUE,
      label text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      last_used_at timestamptz
    )`,
    // Somebody who asks questions. The token lives in their browser only.
    `CREATE TABLE visitors (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      token_hash text NOT NULL UNIQUE,
      provider text CHECK (provider IN ('github', 'google')),
      subject text,
      label text,
      invite_id bigint REFERENCES invites(id) ON DELETE SET NULL,
      expires_at timestamptz NOT NULL
    )`,
    `CREATE TABLE conversations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      visitor_id bigint REFERENCES visitors(id) ON DELETE SET NULL,
      visitor_label text,
      rank int NOT NULL,
      started_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE messages (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role text NOT NULL CHECK (role IN ('visitor', 'assistant')),
      content text NOT NULL,
      facts bigint[] NOT NULL DEFAULT '{}',
      model text,
      tokens int NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX messages_by_conversation ON messages (conversation_id, id)`,
    `CREATE TABLE message_counts (day date NOT NULL, who text NOT NULL, count int NOT NULL, PRIMARY KEY (day, who))`,
  ],
  [
    // `summary_upto` is the last message the summary covers. `summary_retry_at` holds a conversation back after a failure,
    // and doubles as the claim while one server is writing its summary.
    `ALTER TABLE conversations ADD COLUMN summary text`,
    `ALTER TABLE conversations ADD COLUMN summary_upto bigint NOT NULL DEFAULT 0`,
    `ALTER TABLE conversations ADD COLUMN summary_retry_at timestamptz`,
    `CREATE INDEX conversations_by_activity ON conversations (updated_at DESC, id DESC)`,
  ],
  [
    // What the owner is told about. `notify_events` is the short-lived copy of what happened,
    // `notify_outbox` the messages still to send or already sent. Neither holds a secret.
    `CREATE TABLE notify_events (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kind text NOT NULL,
      ref text NOT NULL,
      payload jsonb NOT NULL,
      state text NOT NULL CHECK (state IN ('queued', 'waiting', 'digested')),
      created_at timestamptz NOT NULL,
      UNIQUE (kind, ref)
    )`,
    `CREATE TABLE notify_outbox (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      channel text NOT NULL CHECK (channel IN ('email', 'telegram')),
      kind text NOT NULL CHECK (kind IN ('event', 'burst', 'digest')),
      event_ids bigint[] NOT NULL,
      dedupe_key text NOT NULL,
      state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
      attempts int NOT NULL DEFAULT 0,
      run_after timestamptz NOT NULL,
      claimed_at timestamptz,
      error text,
      created_at timestamptz NOT NULL,
      done_at timestamptz,
      UNIQUE (channel, dedupe_key)
    )`,
    `CREATE INDEX notify_outbox_due ON notify_outbox (run_after) WHERE state = 'pending'`,
    `CREATE TABLE notify_state (key text PRIMARY KEY, value text NOT NULL)`,
  ],
  [
    // What a visitor asked the owner for. It belongs to its conversation and leaves with it.
    `CREATE TABLE requests (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('meeting', 'message')),
      name text NOT NULL,
      email text NOT NULL,
      locale text NOT NULL,
      preferred_time text NOT NULL,
      message text NOT NULL,
      status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'declined', 'done')),
      reply text NOT NULL DEFAULT '',
      meeting jsonb,
      mail text NOT NULL DEFAULT 'none' CHECK (mail IN ('none', 'sent', 'failed', 'off')),
      created_at timestamptz NOT NULL DEFAULT now(),
      answered_at timestamptz
    )`,
    `CREATE INDEX requests_by_conversation ON requests (conversation_id, id)`,
    `CREATE TABLE access_keys (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      key_hash text NOT NULL UNIQUE,
      label text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      last_used_at timestamptz
    )`,
  ],
  [
    `CREATE TABLE links (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      url text NOT NULL UNIQUE,
      site text NOT NULL,
      visibility text NOT NULL DEFAULT 'hidden' CHECK (visibility IN ('hidden', 'public', 'known', 'invited'))
    )`,
    // An article is a source of its own. `digest` tells whether it changed since it was read.
    `ALTER TABLE sources DROP CONSTRAINT sources_kind_check`,
    `ALTER TABLE sources ADD CONSTRAINT sources_kind_check CHECK (kind IN ('document', 'repo', 'article'))`,
    `ALTER TABLE sources ADD COLUMN digest text`,
    `CREATE UNIQUE INDEX one_source_per_article ON sources (url) WHERE kind = 'article'`,
    `INSERT INTO ontology (kind, name, status) VALUES ('relation', 'covers', 'core') ON CONFLICT (kind, name) DO UPDATE SET status = 'core'`,
  ],
  [
    // A richer core, see ADR 0009.
    `INSERT INTO ontology (kind, name, status) VALUES
      ('entity', 'group', 'core'), ('entity', 'school', 'core'), ('entity', 'event', 'core'), ('entity', 'award', 'core'),
      ('entity', 'programming_language', 'core'), ('entity', 'technology', 'core'), ('entity', 'standard', 'core'),
      ('relation', 'part_of', 'core'), ('relation', 'volunteered_at', 'core'), ('relation', 'received', 'core'), ('relation', 'spoke_at', 'core')
      ON CONFLICT (kind, name) DO UPDATE SET status = 'core'`,
    // What the relations already tell. The rest the owner sorts with "Tidy up".
    `UPDATE entities e SET type = 'programming_language' WHERE type = 'language'
      AND EXISTS (SELECT 1 FROM facts f WHERE f.object_id = e.id AND f.relation <> 'speaks') AND NOT EXISTS (SELECT 1 FROM facts f WHERE f.object_id = e.id AND f.relation = 'speaks')
      AND NOT EXISTS (SELECT 1 FROM entities x WHERE x.type = 'programming_language' AND x.key = e.key)`,
    `UPDATE entities e SET type = 'group' WHERE type = 'organization' AND name ~* '(working|community|interest|study|user) group|committee|task force|çalışma grubu|komite'
      AND NOT EXISTS (SELECT 1 FROM entities x WHERE x.type = 'group' AND x.key = e.key)`,
    `UPDATE entities e SET type = 'school' WHERE type = 'organization'
      AND EXISTS (SELECT 1 FROM facts f WHERE f.object_id = e.id AND f.relation = 'studied_at') AND NOT EXISTS (SELECT 1 FROM facts f WHERE f.object_id = e.id AND f.relation = 'works_at')
      AND NOT EXISTS (SELECT 1 FROM entities x WHERE x.type = 'school' AND x.key = e.key)`,
    // How things were before the owner removed an entry, so that it can be undone.
    `ALTER TABLE entities ADD COLUMN removed jsonb`,
  ],
  [
    // Sources that live elsewhere are looked at again from time to time.
    `CREATE TABLE refreshes (id text PRIMARY KEY, at timestamptz NOT NULL, found int, error text)`,
    `ALTER TABLE links ADD COLUMN articles boolean NOT NULL DEFAULT false`,
    `UPDATE links SET articles = true WHERE url LIKE 'https://medium.com/@%' AND EXISTS (SELECT 1 FROM sources WHERE kind = 'article')`,
  ],
  [
    // The person behind the work: hobbies, teams, where they are from, what they want.
    `INSERT INTO ontology (kind, name, status) VALUES
      ('relation', 'interested_in', 'core'), ('relation', 'supports', 'core'), ('relation', 'runs', 'core'), ('relation', 'comes_from', 'core'), ('relation', 'prefers', 'core'), ('relation', 'aims_for', 'core'),
      ('relation', 'took_part_in', 'core'), ('relation', 'organized', 'core')
      ON CONFLICT (kind, name) DO UPDATE SET status = 'core'`,
  ],
  [
    // That an account exists, what was shared there and its numbers are three things to decide on. See ADR 0011.
    `ALTER TABLE links ADD COLUMN posts_visibility text NOT NULL DEFAULT 'hidden' CHECK (posts_visibility IN ('hidden', 'public', 'known', 'invited'))`,
    `ALTER TABLE links ADD COLUMN stats_visibility text NOT NULL DEFAULT 'hidden' CHECK (stats_visibility IN ('hidden', 'public', 'known', 'invited'))`,
    `CREATE TABLE accounts (
      link_id bigint PRIMARY KEY REFERENCES links(id) ON DELETE CASCADE,
      profile jsonb NOT NULL DEFAULT '{}',
      connection uuid NOT NULL DEFAULT gen_random_uuid(),
      insights boolean NOT NULL DEFAULT true,
      read_at timestamptz,
      renew_at timestamptz NOT NULL
    )`,
    `CREATE TABLE posts (
      link_id bigint NOT NULL REFERENCES accounts(link_id) ON DELETE CASCADE,
      post_id text NOT NULL,
      url text NOT NULL,
      kind text NOT NULL,
      caption text NOT NULL,
      at timestamptz NOT NULL,
      stats jsonb NOT NULL DEFAULT '{}',
      PRIMARY KEY (link_id, post_id)
    )`,
    // What this viewer has to be to see each part. A part is never more open than the account itself.
    `CREATE VIEW account_access AS
      SELECT l.id, visibility_rank(l.visibility) AS rank, greatest(visibility_rank(l.visibility), visibility_rank(l.posts_visibility)) AS posts_rank,
        greatest(visibility_rank(l.visibility), visibility_rank(l.stats_visibility)) AS stats_rank
      FROM links l JOIN accounts a ON a.link_id = l.id`,
  ],
  [
    // What only the owner sees of their account: how posts do in detail, who follows, what people write, and how it was before. See ADR 0012.
    `ALTER TABLE accounts ADD COLUMN audience jsonb NOT NULL DEFAULT '{}'`,
    `ALTER TABLE accounts ADD COLUMN filled boolean NOT NULL DEFAULT false`,
    `ALTER TABLE posts ADD COLUMN detail jsonb NOT NULL DEFAULT '{}'`,
    `CREATE TABLE account_days (
      link_id bigint NOT NULL REFERENCES accounts(link_id) ON DELETE CASCADE,
      day date NOT NULL,
      followers int,
      numbers jsonb NOT NULL DEFAULT '{}',
      PRIMARY KEY (link_id, day)
    )`,
    `CREATE TABLE post_days (
      link_id bigint NOT NULL,
      post_id text NOT NULL,
      day date NOT NULL,
      stats jsonb NOT NULL,
      PRIMARY KEY (link_id, post_id, day),
      FOREIGN KEY (link_id, post_id) REFERENCES posts(link_id, post_id) ON DELETE CASCADE
    )`,
    `CREATE TABLE comments (
      link_id bigint NOT NULL,
      post_id text NOT NULL,
      comment_id text NOT NULL,
      text text NOT NULL,
      likes int,
      at timestamptz,
      PRIMARY KEY (link_id, comment_id),
      FOREIGN KEY (link_id, post_id) REFERENCES posts(link_id, post_id) ON DELETE CASCADE
    )`,
  ],
  [
    // Whether the owner has opened a request. One that was answered has been read.
    `ALTER TABLE requests ADD COLUMN seen_at timestamptz`,
    `UPDATE requests SET seen_at = coalesce(answered_at, now()) WHERE status <> 'new'`,
  ],
  [
    // The owner's star, and up to when they have read. What was there before counts as read.
    `ALTER TABLE conversations ADD COLUMN starred boolean NOT NULL DEFAULT false, ADD COLUMN seen_at timestamptz`,
    `UPDATE conversations SET seen_at = updated_at`,
  ],
  [
    // Answers the owner is working on in Telegram, and which request a message there is about.
    `CREATE TABLE telegram_drafts (
      id bigserial PRIMARY KEY, request_id bigint REFERENCES requests(id) ON DELETE CASCADE, instruction text NOT NULL, answer jsonb,
      -- When the request had been answered as the draft was begun. Another answer since then makes the draft useless.
      answered_before timestamptz,
      state text NOT NULL CHECK (state IN ('pick', 'ready', 'used', 'old')), created_at timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE telegram_messages (
      chat text NOT NULL, message_id bigint NOT NULL, request_id bigint NOT NULL REFERENCES requests(id) ON DELETE CASCADE, draft_id bigint REFERENCES telegram_drafts(id) ON DELETE SET NULL,
      PRIMARY KEY (chat, message_id)
    )`,
  ],
  [
    // Apps the owner connected by signing in. They stand beside the keys, without one of their own, and hold tokens that run out.
    `ALTER TABLE access_keys ALTER COLUMN key_hash DROP NOT NULL, ADD COLUMN client_hash text, ADD CHECK ((key_hash IS NULL) <> (client_hash IS NULL))`,
    `CREATE TABLE oauth_codes (
      code_hash text PRIMARY KEY, client_hash text NOT NULL, redirect_uri text NOT NULL, challenge text NOT NULL, label text NOT NULL, expires_at timestamptz NOT NULL
    )`,
    `CREATE TABLE oauth_tokens (
      token_hash text PRIMARY KEY, key_id bigint NOT NULL REFERENCES access_keys(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('access', 'refresh')), expires_at timestamptz NOT NULL, used_at timestamptz
    )`,
    `CREATE INDEX oauth_tokens_key ON oauth_tokens (key_id)`,
  ],
  [
    // What was noted about a conversation, for the page "Today". It goes with the conversation.
    `ALTER TABLE conversations ADD COLUMN topics text[] NOT NULL DEFAULT '{}', ADD COLUMN chance jsonb, ADD COLUMN odd text, ADD COLUMN noted_at timestamptz`,
    `CREATE TABLE gaps (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      question text NOT NULL, done boolean NOT NULL DEFAULT false
    )`,
    `CREATE INDEX gaps_by_conversation ON gaps (conversation_id)`,
    // The only thing that outlives a conversation: how often a topic came up on a day.
    `CREATE TABLE topic_days (day date NOT NULL, topic text NOT NULL, count int NOT NULL, PRIMARY KEY (day, topic))`,
    // Older summaries were written from cut messages. Those of the last month are written once more.
    `UPDATE conversations SET summary_upto = 0, summary_retry_at = NULL WHERE updated_at > now() - interval '30 days'`,
  ],
  [
    // How an answer came about: names, numbers and ids, never words of anybody. It goes with the conversation.
    `CREATE TABLE traces (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, message_id bigint NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
      version text NOT NULL, outcome text NOT NULL CHECK (outcome IN ('ok', 'limit', 'stopped', 'error')),
      duration_ms int NOT NULL, first_ms int, created_at timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE trace_steps (
      trace_id bigint NOT NULL REFERENCES traces(id) ON DELETE CASCADE, seq int NOT NULL,
      kind text NOT NULL CHECK (kind IN ('small', 'main', 'backup', 'tool')), name text NOT NULL,
      duration_ms int NOT NULL, tokens int, fact_ids bigint[] NOT NULL DEFAULT '{}', error text, PRIMARY KEY (trace_id, seq)
    )`,
  ],
];
