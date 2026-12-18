// Append only: never edit a migration that has shipped; add a new one.
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id uuid PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  -- Login sessions. Only a hash of the cookie token is stored.
  CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX sessions_user_id ON sessions(user_id);

  -- Everything a user saves, one row per item: kind is facts | versions | applications | learning | session.
  -- data holds the item exactly as the contract types describe it (shared/types.ts).
  -- seq keeps items in the order they were first saved (an update keeps its place).
  CREATE TABLE items (
    seq bigint GENERATED ALWAYS AS IDENTITY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind text NOT NULL,
    id text NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind, id)
  );
  `,
];
