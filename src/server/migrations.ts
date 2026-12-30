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
];
