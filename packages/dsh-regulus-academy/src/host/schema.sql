CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  profile_summary TEXT NOT NULL DEFAULT '',
  profile_background TEXT NOT NULL DEFAULT '',
  profile_goal TEXT NOT NULL DEFAULT '',
  profile_preference TEXT NOT NULL DEFAULT '',
  onboarded_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS domains (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  tree_json TEXT NOT NULL,
  nodes_json TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'skill_pack',
  field TEXT NOT NULL DEFAULT '',
  field_source TEXT NOT NULL DEFAULT '',
  parent_slug TEXT NOT NULL DEFAULT '',
  tree_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_domains_user_slug ON domains(user_id, slug) WHERE slug != '';
CREATE TABLE IF NOT EXISTS user_progress (
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL,
  node_key TEXT NOT NULL,
  layer TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  mastery REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, domain_id, node_key)
);
CREATE TABLE IF NOT EXISTS mistakes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL,
  node_key TEXT NOT NULL,
  concept TEXT NOT NULL,
  wrong_count INTEGER NOT NULL DEFAULT 1,
  last_wrong TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL,
  node_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  phase TEXT NOT NULL DEFAULT 'explain',
  context_json TEXT NOT NULL DEFAULT '{}',
  domain_slug TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS session_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS node_notes (
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL,
  node_key TEXT NOT NULL,
  content_md TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, domain_id, node_key)
);
CREATE TABLE IF NOT EXISTS domain_build_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  result_json TEXT,
  error TEXT,
  job_kind TEXT NOT NULL DEFAULT 'build',
  domain_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_domain_access (
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL,
  node_key TEXT NOT NULL DEFAULT '',
  accessed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, domain_id)
);
CREATE TABLE IF NOT EXISTS user_domain_profiles (
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, domain_id)
);
CREATE TABLE IF NOT EXISTS planning_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT 'intake',
  plan_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS planning_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS aside_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL DEFAULT '',
  node_key TEXT NOT NULL DEFAULT '',
  coach_session_id TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  anchor_text TEXT NOT NULL DEFAULT '',
  intent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS term_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL DEFAULT '',
  node_key TEXT NOT NULL DEFAULT '',
  normalized_term TEXT NOT NULL,
  original_text TEXT NOT NULL DEFAULT '',
  card_json TEXT NOT NULL DEFAULT '{}',
  hit_count INTEGER NOT NULL DEFAULT 1,
  last_hit_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, domain_id, normalized_term)
);
CREATE TABLE IF NOT EXISTS knowledge_gaps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL DEFAULT '',
  node_key TEXT NOT NULL DEFAULT '',
  concept TEXT NOT NULL,
  source TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  severity REAL NOT NULL DEFAULT 1,
  reason TEXT NOT NULL DEFAULT '',
  matched_domain_id TEXT NOT NULL DEFAULT '',
  matched_node_key TEXT NOT NULL DEFAULT '',
  resolved_at TEXT,
  last_hit_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, domain_id, concept, source)
);
CREATE TABLE IF NOT EXISTS domain_sources (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  domain_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  byte_size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  concept TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  last_hit_at TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  UNIQUE (user_id, concept)
);
