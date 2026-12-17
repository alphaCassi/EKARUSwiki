-- EKARUS scheduler database (SQLite)

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    institute     TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    is_admin      INTEGER NOT NULL DEFAULT 0,
    verified      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL
);

-- One row per observing night the admin opens for proposals.
-- status: open (can be requested), closed (not offered), booked (allocated)
CREATE TABLE IF NOT EXISTS nights (
    id          INTEGER PRIMARY KEY,
    date        TEXT NOT NULL UNIQUE,          -- YYYY-MM-DD, the evening the night starts
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'booked')),
    note        TEXT NOT NULL DEFAULT '',
    proposal_id INTEGER REFERENCES proposals(id)
);

-- status: submitted, accepted, rejected, withdrawn
CREATE TABLE IF NOT EXISTS proposals (
    id            INTEGER PRIMARY KEY,
    code          TEXT NOT NULL UNIQUE,
    user_id       INTEGER NOT NULL REFERENCES users(id),
    title         TEXT NOT NULL,
    summary       TEXT NOT NULL,
    science_case  TEXT NOT NULL,
    mode          TEXT NOT NULL,
    observers     TEXT NOT NULL DEFAULT '',
    constraints   TEXT NOT NULL DEFAULT '',
    min_nights    INTEGER NOT NULL DEFAULT 1,
    nights_estimate INTEGER NOT NULL DEFAULT 0,   -- proposals sent without dates: nights needed (else 0)
    notes         TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'submitted'
                  CHECK (status IN ('submitted', 'accepted', 'rejected', 'withdrawn')),
    admin_message TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proposal_targets (
    id          INTEGER PRIMARY KEY,
    proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    ra          TEXT NOT NULL DEFAULT '',
    dec         TEXT NOT NULL DEFAULT '',
    mag         TEXT NOT NULL DEFAULT ''
);

-- Nights requested by a proposal
CREATE TABLE IF NOT EXISTS proposal_nights (
    proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
    night_id    INTEGER NOT NULL REFERENCES nights(id) ON DELETE CASCADE,
    PRIMARY KEY (proposal_id, night_id)
);

-- Timeline shown on each proposal (submitted, accepted, ...)
CREATE TABLE IF NOT EXISTS events (
    id          INTEGER PRIMARY KEY,
    proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    actor_id    INTEGER REFERENCES users(id),
    action      TEXT NOT NULL,
    message     TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_proposals_user ON proposals(user_id);
CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);
CREATE INDEX IF NOT EXISTS idx_nights_date ON nights(date);

-- Messages sent from the wiki: "contact" (change requests) and "access" (wiki sign-in requests)
CREATE TABLE IF NOT EXISTS messages (
    id         INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('contact', 'access')),
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,
    topic      TEXT NOT NULL DEFAULT '',
    page       TEXT NOT NULL DEFAULT '',
    body       TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'done')),
    ip_hash    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);

-- EKARUS team members: sign in with their e-mail only (no password) to the wiki,
-- the admin pages (if admin) and the observation schedule.
CREATE TABLE IF NOT EXISTS team (
    email    TEXT PRIMARY KEY,
    name     TEXT NOT NULL DEFAULT '',
    added_at TEXT NOT NULL
);

-- Protection against bots and guessing: recent attempts per connection, and a sign-in log for admins.
CREATE TABLE IF NOT EXISTS attempts (
    id      INTEGER PRIMARY KEY,
    kind    TEXT NOT NULL,          -- signin, admin, login, register, forgot
    ip_hash TEXT NOT NULL,
    at      REAL NOT NULL           -- unix time
);
CREATE INDEX IF NOT EXISTS idx_attempts ON attempts(kind, ip_hash, at);

CREATE TABLE IF NOT EXISTS signin_log (
    id      INTEGER PRIMARY KEY,
    at      TEXT NOT NULL,
    email   TEXT NOT NULL,
    source  TEXT NOT NULL,          -- wiki, server, admin, observer
    ok      INTEGER NOT NULL,
    reason  TEXT NOT NULL DEFAULT '',
    ip_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_signin_log_at ON signin_log(at);

-- Files attached to a proposal (optional). Stored under instance/uploads/<proposal id>/.
CREATE TABLE IF NOT EXISTS proposal_files (
    id          INTEGER PRIMARY KEY,
    proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
    filename    TEXT NOT NULL,      -- name as uploaded, for display and download
    stored      TEXT NOT NULL,      -- random name on disk
    size        INTEGER NOT NULL,
    uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proposal_files ON proposal_files(proposal_id);
