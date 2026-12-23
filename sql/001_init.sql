-- 1. brands: one row per WhatsApp lead. One number = one trial, one domain = one trial.
CREATE TABLE IF NOT EXISTS brands (
  id                        CHAR(36)     NOT NULL,
  wa_id                     VARCHAR(32)  NOT NULL,
  display_name              VARCHAR(120) NULL,
  email                     VARCHAR(190) NULL,
  -- brand profile
  website_url               VARCHAR(500) NULL,
  website_domain            VARCHAR(190) NULL,
  name                      VARCHAR(190) NULL,
  industry                  VARCHAR(120) NULL,
  description               TEXT         NULL,
  profile_json              LONGTEXT     NULL,
  logo_path                 VARCHAR(500) NULL,
  template_image_path       VARCHAR(500) NULL,
  -- bot state and filter result
  step                      VARCHAR(32)  NOT NULL DEFAULT 'started',
  status                    VARCHAR(24)  NOT NULL DEFAULT 'active',  -- active|completed|blocked|abandoned|cleaned
  block_reason              VARCHAR(64)  NULL,
  -- webhook dedupe and rate limit
  last_message_id           VARCHAR(128) NULL,
  rate_window_start         DATETIME(6)  NULL,
  rate_count                INT          NOT NULL DEFAULT 0,
  -- entry gate (first touch) and consent
  entry_source              VARCHAR(24)  NOT NULL DEFAULT 'direct',
  entry_ref                 VARCHAR(64)  NULL,
  ad_source_id              VARCHAR(64)  NULL,
  ad_headline               VARCHAR(255) NULL,
  ctwa_clid                 VARCHAR(255) NULL,
  marketing_opt_in_at       DATETIME(6)  NULL,
  opted_out_at              DATETIME(6)  NULL,
  followups_sent            TINYINT      NOT NULL DEFAULT 0,
  -- posting link, one live link at a time; only the sha256 is stored
  launch_token_hash         CHAR(64)     NULL,
  launch_token_expires_at   DATETIME(6)  NULL,
  launch_token_used_at      DATETIME(6)  NULL,
  -- LinkedIn connection
  linkedin_member_urn       VARCHAR(64)  NULL,
  linkedin_token_enc        TEXT         NULL,
  linkedin_token_expires_at DATETIME(6)  NULL,
  linkedin_connected_at     DATETIME(6)  NULL,
  -- Meta connection: one login covers Facebook and Instagram
  meta_user_token_enc       TEXT         NULL,
  meta_token_expires_at     DATETIME(6)  NULL,
  meta_page_id              VARCHAR(64)  NULL,
  meta_page_name            VARCHAR(190) NULL,
  meta_page_token_enc       TEXT         NULL,
  meta_ig_id                VARCHAR(64)  NULL,
  meta_ig_username          VARCHAR(120) NULL,
  facebook_connected_at     DATETIME(6)  NULL,
  instagram_connected_at    DATETIME(6)  NULL,
  -- CRM
  notion_page_id            VARCHAR(64)  NULL,
  notion_synced_at          DATETIME(6)  NULL,      -- Notion has every change up to here
  ad_events_sent            VARCHAR(190) NOT NULL DEFAULT '',  -- names already sent to Meta, with commas
  created_at                DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),  -- 7-day window start
  updated_at                DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
                                         ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT pk_brands PRIMARY KEY (id),
  UNIQUE KEY uq_brands_wa_id (wa_id),
  UNIQUE KEY uq_brands_domain (website_domain),
  UNIQUE KEY uq_brands_launch_token (launch_token_hash),
  KEY idx_brands_status_step (status, step),
  KEY idx_brands_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. campaigns: exactly one per brand.
--    platform_mix_json: [{"platform":"LinkedIn","count":1}, ...], total 3, only enabled platforms.
--    posts_json: 3 x {idx, platform, hook, caption, image_path, preview_path, image_size, quality: ok|low,
--      scheduled_at, status: draft|scheduled|publishing|published|failed|needs_check,
--      time_zone (when the time was chosen in the chat), publish_started_at, platform_post_id, platform_post_url, error}
--    version: optimistic lock for posts_json. next_publish_at: earliest due post, for the cron.
CREATE TABLE IF NOT EXISTS campaigns (
  id                     CHAR(36)     NOT NULL,
  brand_id               CHAR(36)     NOT NULL,
  status                 VARCHAR(24)  NOT NULL DEFAULT 'preparing', -- preparing|generating|ready|failed|scheduled|completed
  platform_mix_json      TEXT         NULL,
  generation_started_at  DATETIME(6)  NULL,
  generation_attempts    TINYINT      NOT NULL DEFAULT 0,
  generated_at           DATETIME(6)  NULL,
  error                  VARCHAR(255) NULL,
  brief_json             LONGTEXT     NULL,   -- the lead's 3 answers, then auto-brief + research + strategy, saved so a retry can resume
  posts_json             LONGTEXT     NULL,
  version                INT          NOT NULL DEFAULT 0,
  next_publish_at        DATETIME(6)  NULL,
  publish_lock_until     DATETIME(6)  NULL,
  created_at             DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at             DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
                                      ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT pk_campaigns PRIMARY KEY (id),
  UNIQUE KEY uq_campaigns_brand (brand_id),
  KEY idx_campaigns_next_publish (next_publish_at),
  KEY idx_campaigns_status_gen (status, generation_started_at),
  CONSTRAINT fk_campaigns_brand FOREIGN KEY (brand_id)
    REFERENCES brands (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Rollback: DROP TABLE IF EXISTS campaigns; DROP TABLE IF EXISTS brands;
