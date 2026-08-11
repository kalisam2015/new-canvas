CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    username VARCHAR(32) NOT NULL UNIQUE,
    display_name VARCHAR(32) NOT NULL,
    email VARCHAR(254) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    avatar_url TEXT NOT NULL DEFAULT '',
    role VARCHAR(16) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    user_agent TEXT NOT NULL DEFAULT '',
    ip INET,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (LOWER(email)) WHERE email <> '';

CREATE TABLE IF NOT EXISTS app_settings (
    key VARCHAR(64) PRIMARY KEY,
    value TEXT NOT NULL
);

INSERT INTO app_settings (key, value)
SELECT 'setup_completed', CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'true' ELSE 'false' END
WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'setup_completed');

INSERT INTO app_settings (key, value)
VALUES ('email_verification_required', 'false')
ON CONFLICT (key) DO NOTHING;
INSERT INTO app_settings (key, value)
VALUES ('online_payment_enabled', 'false')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS prompt_sources (
    id TEXT PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    url TEXT NOT NULL,
    homepage TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    visible_to_users BOOLEAN NOT NULL DEFAULT TRUE,
    built_in BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    item_count INTEGER NOT NULL DEFAULT 0,
    last_success_at TIMESTAMPTZ,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE prompt_sources ADD COLUMN IF NOT EXISTS visible_to_users BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE prompt_sources ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE prompt_sources ADD COLUMN IF NOT EXISTS item_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE prompt_sources ADD COLUMN IF NOT EXISTS last_success_at TIMESTAMPTZ;
ALTER TABLE prompt_sources ADD COLUMN IF NOT EXISTS last_error TEXT NOT NULL DEFAULT '';
UPDATE prompt_sources SET visible_to_users = enabled;

INSERT INTO prompt_sources (id, name, url, homepage, enabled, visible_to_users, built_in, sort_order)
VALUES
    ('banana-prompt-quicker', 'Banana Prompt Quicker', 'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/banana-prompt-quicker.json', 'https://glidea.github.io/banana-prompt-quicker/', TRUE, TRUE, TRUE, 10),
    ('davidwu-gpt-image2-prompts', 'DavidWu GPT Image 2', 'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/davidwu-gpt-image2-prompts.json', 'https://github.com/davidwuw0811-boop/awesome-gpt-image2-prompts', TRUE, TRUE, TRUE, 20),
    ('awesome-gpt-image', 'Awesome GPT Image', 'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/awesome-gpt-image.json', 'https://github.com/ZeroLu/awesome-gpt-image', TRUE, TRUE, TRUE, 30),
    ('awesome-gpt4o-image-prompts', 'Awesome GPT-4o', 'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/awesome-gpt4o-image-prompts.json', 'https://github.com/ImgEdify/Awesome-GPT4o-Image-Prompts', TRUE, TRUE, TRUE, 40),
    ('youmind-gpt-image-2', 'YouMind GPT Image 2', 'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/youmind-gpt-image-2.json', 'https://github.com/YouMind-OpenLab/awesome-gpt-image-2', TRUE, TRUE, TRUE, 50),
    ('youmind-nano-banana-pro', 'YouMind Nano Banana Pro', 'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/youmind-nano-banana-pro.json', 'https://github.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts', TRUE, TRUE, TRUE, 60)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS prompt_items (
    source_id TEXT NOT NULL REFERENCES prompt_sources(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    cover_url TEXT NOT NULL DEFAULT '',
    reference_image_urls TEXT[] NOT NULL DEFAULT '{}',
    tags TEXT[] NOT NULL DEFAULT '{}',
    source_url TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (source_id, item_id)
);
CREATE INDEX IF NOT EXISTS prompt_items_source_idx ON prompt_items (source_id);

CREATE INDEX IF NOT EXISTS user_sessions_active_idx ON user_sessions (token_hash, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id UUID PRIMARY KEY,
    admin_id UUID NOT NULL REFERENCES users(id),
    action VARCHAR(64) NOT NULL,
    target_type VARCHAR(32) NOT NULL,
    target_id TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_audit_logs_admin_idx ON admin_audit_logs (admin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_logs_target_idx ON admin_audit_logs (target_type, target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS email_verification_codes (
    id UUID PRIMARY KEY,
    email VARCHAR(254) NOT NULL,
    purpose VARCHAR(32) NOT NULL CHECK (purpose IN ('register')),
    code_hash CHAR(64) NOT NULL,
    ip INET,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS email_verification_codes_lookup_idx ON email_verification_codes (email, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS email_verification_codes_ip_idx ON email_verification_codes (ip, created_at DESC);

CREATE TABLE IF NOT EXISTS user_preferences (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data_encrypted TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS data_encrypted TEXT NOT NULL DEFAULT '';
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS credit_accounts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS credit_ledger (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount BIGINT NOT NULL,
    balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
    type VARCHAR(32) NOT NULL,
    reference_id UUID,
    operator_id UUID REFERENCES users(id),
    remark TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE credit_ledger DROP CONSTRAINT IF EXISTS credit_ledger_type_check;
ALTER TABLE credit_ledger ADD CONSTRAINT credit_ledger_type_check CHECK (type IN ('recharge', 'admin_adjust', 'generation_reserve', 'generation_refund'));
ALTER TABLE credit_ledger DROP CONSTRAINT IF EXISTS credit_ledger_amount_check;
ALTER TABLE credit_ledger ADD CONSTRAINT credit_ledger_amount_check CHECK ((type = 'generation_reserve' AND amount < 0) OR (type = 'generation_refund' AND amount > 0) OR (type IN ('recharge', 'admin_adjust') AND amount <> 0));
ALTER TABLE credit_ledger ADD COLUMN IF NOT EXISTS source_type VARCHAR(32) NOT NULL DEFAULT 'legacy';
ALTER TABLE credit_ledger DROP CONSTRAINT IF EXISTS credit_ledger_source_type_check;
UPDATE credit_ledger SET source_type = CASE WHEN type = 'recharge' THEN 'payment_order' WHEN type IN ('generation_reserve', 'generation_refund') THEN 'generation_order' WHEN type = 'admin_adjust' THEN 'user' ELSE 'legacy' END WHERE source_type IN ('legacy', 'recharge_order');
ALTER TABLE credit_ledger ADD CONSTRAINT credit_ledger_source_type_check CHECK (source_type IN ('legacy', 'user', 'payment_order', 'generation_order'));
ALTER TABLE credit_ledger DROP CONSTRAINT IF EXISTS credit_ledger_generation_reference_check;
ALTER TABLE credit_ledger ADD CONSTRAINT credit_ledger_generation_reference_check CHECK (source_type <> 'generation_order' OR (reference_id IS NOT NULL AND type IN ('generation_reserve', 'generation_refund')));
ALTER TABLE credit_ledger ADD COLUMN IF NOT EXISTS audit_log_id UUID REFERENCES admin_audit_logs(id);
ALTER TABLE credit_ledger DROP CONSTRAINT IF EXISTS credit_ledger_audit_log_id_fkey;
ALTER TABLE credit_ledger ADD CONSTRAINT credit_ledger_audit_log_id_fkey FOREIGN KEY (audit_log_id) REFERENCES admin_audit_logs(id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX IF NOT EXISTS credit_ledger_user_created_idx ON credit_ledger (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS credit_ledger_created_idx ON credit_ledger (created_at DESC);
CREATE INDEX IF NOT EXISTS credit_ledger_source_idx ON credit_ledger (source_type, reference_id);
DROP INDEX IF EXISTS credit_ledger_generation_order_entry_idx;
CREATE INDEX IF NOT EXISTS credit_ledger_generation_order_entry_idx ON credit_ledger (reference_id, type) WHERE source_type = 'generation_order' AND type IN ('generation_reserve', 'generation_refund');
CREATE INDEX IF NOT EXISTS credit_ledger_audit_idx ON credit_ledger (audit_log_id);

DROP TABLE IF EXISTS recharge_orders;
INSERT INTO credit_accounts (user_id) SELECT id FROM users ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS payment_packages (
    id UUID PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    credits BIGINT NOT NULL CHECK (credits >= 0),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO payment_packages (id, name, amount_cents, credits, enabled, sort_order)
VALUES
    ('10000000-0000-4000-8000-000000000020', '基础充值', 2000, 2000, TRUE, 10),
    ('10000000-0000-4000-8000-000000000050', '常用充值', 5000, 5000, TRUE, 20),
    ('10000000-0000-4000-8000-000000000100', '推荐充值', 10000, 10000, TRUE, 30),
    ('10000000-0000-4000-8000-000000000500', '大额充值', 50000, 50000, TRUE, 40),
    ('10000000-0000-4000-8000-000000001000', '企业充值', 100000, 100000, TRUE, 50),
    ('10000000-0000-4000-8000-000000005000', '旗舰充值', 500000, 500000, TRUE, 60)
ON CONFLICT (id) DO NOTHING;
UPDATE payment_packages SET credits = amount_cents WHERE id IN (
    '10000000-0000-4000-8000-000000000020',
    '10000000-0000-4000-8000-000000000050',
    '10000000-0000-4000-8000-000000000100',
    '10000000-0000-4000-8000-000000000500',
    '10000000-0000-4000-8000-000000001000',
    '10000000-0000-4000-8000-000000005000'
);
UPDATE payment_packages SET enabled = FALSE WHERE id = '10000000-0000-4000-8000-000000000010';

CREATE TABLE IF NOT EXISTS payment_orders (
    id UUID PRIMARY KEY,
    order_no VARCHAR(64) NOT NULL UNIQUE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    package_id UUID REFERENCES payment_packages(id) ON DELETE SET NULL,
    provider VARCHAR(32) NOT NULL DEFAULT 'epay',
    payment_type VARCHAR(16) NOT NULL DEFAULT 'cashier',
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    credits BIGINT NOT NULL CHECK (credits > 0),
    status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'credited', 'closed', 'expired')),
    pay_url TEXT NOT NULL DEFAULT '',
    provider_trade_no TEXT NOT NULL DEFAULT '',
    callback_payload JSONB NOT NULL DEFAULT '{}',
    expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '30 minutes',
    paid_at TIMESTAMPTZ,
    credited_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS payment_orders_user_created_idx ON payment_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_orders_status_idx ON payment_orders (status, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS payment_orders_provider_trade_unique_idx ON payment_orders (provider, provider_trade_no) WHERE provider_trade_no <> '';
ALTER TABLE payment_orders ALTER COLUMN payment_type SET DEFAULT 'cashier';

CREATE TABLE IF NOT EXISTS pricing_rules (
    id UUID PRIMARY KEY,
    capability VARCHAR(32) NOT NULL CHECK (capability IN ('image', 'video', 'video-analysis', 'audio', 'transcription', 'text')),
    model VARCHAR(128) NOT NULL,
    credits BIGINT NOT NULL CHECK (credits > 0),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    remark TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (capability, model)
);

CREATE INDEX IF NOT EXISTS pricing_rules_capability_idx ON pricing_rules (capability, enabled);

ALTER TABLE pricing_rules ADD COLUMN IF NOT EXISTS operation VARCHAR(32) NOT NULL DEFAULT 'generate';
ALTER TABLE pricing_rules ADD COLUMN IF NOT EXISTS billing_mode VARCHAR(32) NOT NULL DEFAULT 'fixed';
ALTER TABLE pricing_rules ADD COLUMN IF NOT EXISTS unit_credits BIGINT NOT NULL DEFAULT 0 CHECK (unit_credits >= 0);
ALTER TABLE pricing_rules ADD COLUMN IF NOT EXISTS conditions JSONB NOT NULL DEFAULT '{}';
ALTER TABLE pricing_rules ADD COLUMN IF NOT EXISTS priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pricing_rules ADD COLUMN IF NOT EXISTS rule_number BIGSERIAL;
ALTER TABLE pricing_rules DROP CONSTRAINT IF EXISTS pricing_rules_capability_model_key;
ALTER TABLE pricing_rules DROP CONSTRAINT IF EXISTS pricing_rules_credits_check;
ALTER TABLE pricing_rules ADD CONSTRAINT pricing_rules_credits_check CHECK (credits >= 0);
UPDATE pricing_rules SET billing_mode = 'per_item', unit_credits = CASE WHEN unit_credits > 0 THEN unit_credits ELSE credits END, credits = 0 WHERE capability = 'image';
UPDATE pricing_rules SET capability = 'transcription' WHERE capability = 'audio' AND operation = 'transcription';

ALTER TABLE pricing_rules DROP CONSTRAINT IF EXISTS pricing_rules_capability_check;
ALTER TABLE pricing_rules ALTER COLUMN capability TYPE VARCHAR(32);
ALTER TABLE pricing_rules ADD CONSTRAINT pricing_rules_capability_check CHECK (capability IN ('image', 'video', 'video-analysis', 'audio', 'transcription', 'text'));
CREATE UNIQUE INDEX IF NOT EXISTS pricing_rules_exact_match_idx ON pricing_rules (capability, model, operation, conditions);
CREATE UNIQUE INDEX IF NOT EXISTS pricing_rules_rule_number_idx ON pricing_rules (rule_number);
DELETE FROM pricing_rules;

CREATE TABLE IF NOT EXISTS image_feature_pricing_rules (
    feature_code VARCHAR(64) PRIMARY KEY CHECK (feature_code IN ('image.normal', 'image.competitor', 'image.detail', 'video.generate', 'video.storyboard.deepgram_off', 'video.storyboard.deepgram_on')),
    unit_credits BIGINT NOT NULL CHECK (unit_credits > 0),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    remark TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE image_feature_pricing_rules ADD COLUMN IF NOT EXISTS name VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE image_feature_pricing_rules ADD COLUMN IF NOT EXISTS billing_mode VARCHAR(16) NOT NULL DEFAULT 'per_item';
ALTER TABLE image_feature_pricing_rules ADD COLUMN IF NOT EXISTS deepgram_enabled BOOLEAN;
INSERT INTO image_feature_pricing_rules (feature_code, unit_credits, enabled, remark) VALUES
    ('image.normal', 10, TRUE, '普通生图：成功 1 张计费'),
    ('image.competitor', 10, TRUE, '竞品复刻：成功 1 张计费'),
    ('image.detail', 10, TRUE, '详情图生成：成功 1 套计费'),
    ('video.generate', 10, TRUE, '视频生成：成功 1 条计费')
ON CONFLICT (feature_code) DO NOTHING;
UPDATE image_feature_pricing_rules SET name = CASE feature_code WHEN 'image.normal' THEN '普通生图' WHEN 'image.competitor' THEN '竞品复刻' WHEN 'image.detail' THEN '详情图生成' WHEN 'video.generate' THEN '视频生成' ELSE name END WHERE name = '';
ALTER TABLE image_feature_pricing_rules DROP CONSTRAINT IF EXISTS image_feature_pricing_rules_feature_code_check;
ALTER TABLE image_feature_pricing_rules ADD CONSTRAINT image_feature_pricing_rules_feature_code_check CHECK (feature_code LIKE 'image.%' OR feature_code LIKE 'video.%' OR feature_code LIKE 'text.%' OR feature_code LIKE 'audio.%');
INSERT INTO image_feature_pricing_rules (feature_code, name, unit_credits, enabled, remark, billing_mode) VALUES
('text.reverse_prompt', '反推提示词', 1, FALSE, '图片反推提示词功能单次价格。', 'fixed'),
('text.generate', '文本生成', 1, FALSE, '文本生成功能单次价格。', 'fixed'),
('audio.generate', '音频生成', 1, FALSE, '音频生成功能单次价格。', 'fixed')
ON CONFLICT (feature_code) DO NOTHING;
DELETE FROM image_feature_pricing_rules WHERE feature_code LIKE 'image.custom.%' OR feature_code LIKE 'video.custom.%';

CREATE TABLE IF NOT EXISTS generation_orders (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    capability VARCHAR(32) NOT NULL CHECK (capability IN ('image', 'video', 'video-analysis', 'audio', 'transcription', 'text')),
    model VARCHAR(128) NOT NULL,
    channel_id VARCHAR(64) NOT NULL,
    credits BIGINT NOT NULL CHECK (credits > 0),
    status VARCHAR(16) NOT NULL CHECK (status IN ('reserved', 'processing', 'submitted', 'completed', 'failed', 'refunded', 'cancelled', 'expired')),
    idempotency_key VARCHAR(128) NOT NULL DEFAULT '',
    pricing_rule_id UUID REFERENCES pricing_rules(id) ON DELETE SET NULL,
    request_meta JSONB NOT NULL DEFAULT '{}',
    pricing_snapshot JSONB NOT NULL DEFAULT '{}',
    upstream_task_id TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128) NOT NULL DEFAULT '';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS pricing_rule_id UUID REFERENCES pricing_rules(id);
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS request_meta JSONB NOT NULL DEFAULT '{}';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS pricing_snapshot JSONB NOT NULL DEFAULT '{}';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS channel_name VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS channel_type VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS channel_protocol VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS channel_base_url TEXT NOT NULL DEFAULT '';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS feature_code VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS requested_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS successful_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE generation_orders ADD COLUMN IF NOT EXISTS completed_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE generation_orders DROP CONSTRAINT IF EXISTS generation_orders_pricing_rule_id_fkey;
ALTER TABLE generation_orders ADD CONSTRAINT generation_orders_pricing_rule_id_fkey
    FOREIGN KEY (pricing_rule_id) REFERENCES pricing_rules(id) ON DELETE SET NULL;
ALTER TABLE generation_orders DROP CONSTRAINT IF EXISTS generation_orders_status_check;
ALTER TABLE generation_orders ADD CONSTRAINT generation_orders_status_check CHECK (status IN ('reserved', 'processing', 'submitted', 'completed', 'failed', 'refunded', 'cancelled', 'expired'));
ALTER TABLE generation_orders DROP CONSTRAINT IF EXISTS generation_orders_capability_check;
ALTER TABLE generation_orders ALTER COLUMN capability TYPE VARCHAR(32);
UPDATE generation_orders SET capability = 'transcription' WHERE capability = 'audio' AND COALESCE(request_meta->>'operation', '') = 'transcription';
ALTER TABLE generation_orders ADD CONSTRAINT generation_orders_capability_check CHECK (capability IN ('image', 'video', 'video-analysis', 'audio', 'transcription', 'text'));
ALTER TABLE generation_orders DROP CONSTRAINT IF EXISTS generation_orders_credits_check;
ALTER TABLE generation_orders ADD CONSTRAINT generation_orders_credits_check CHECK (credits >= 0);
CREATE UNIQUE INDEX IF NOT EXISTS generation_orders_user_idempotency_idx ON generation_orders (user_id, idempotency_key) WHERE idempotency_key <> '';

CREATE INDEX IF NOT EXISTS generation_orders_user_idx ON generation_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS generation_orders_created_idx ON generation_orders (created_at DESC);
CREATE INDEX IF NOT EXISTS generation_orders_status_created_idx ON generation_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS generation_orders_capability_created_idx ON generation_orders (capability, created_at DESC);

CREATE TABLE IF NOT EXISTS generation_events (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES generation_orders(id) ON DELETE CASCADE,
    type VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT '',
    channel_id VARCHAR(64) NOT NULL DEFAULT '',
    details JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS generation_events_order_idx ON generation_events (order_id, created_at ASC);

CREATE TABLE IF NOT EXISTS platform_channels (
    id UUID PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    protocol VARCHAR(32) NOT NULL CHECK (protocol IN ('openai', 'gemini', 'seedance', 'ark', 'deepgram')),
    channel_type VARCHAR(32) NOT NULL DEFAULT 'openai',
    base_url TEXT NOT NULL,
    api_key_encrypted TEXT NOT NULL,
    models TEXT[] NOT NULL DEFAULT '{}',
    capabilities TEXT[] NOT NULL DEFAULT ARRAY['text', 'image', 'audio', 'video'],
    priority INTEGER NOT NULL DEFAULT 0,
    weight INTEGER NOT NULL DEFAULT 1,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE platform_channels ADD COLUMN IF NOT EXISTS channel_type VARCHAR(32) NOT NULL DEFAULT 'openai';
ALTER TABLE platform_channels ADD COLUMN IF NOT EXISTS capabilities TEXT[] NOT NULL DEFAULT ARRAY['text', 'image', 'audio', 'video'];
ALTER TABLE platform_channels ADD COLUMN IF NOT EXISTS model_capabilities JSONB NOT NULL DEFAULT '{}';
ALTER TABLE platform_channels ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}';
ALTER TABLE platform_channels ADD COLUMN IF NOT EXISTS priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE platform_channels ADD COLUMN IF NOT EXISTS weight INTEGER NOT NULL DEFAULT 1;
ALTER TABLE platform_channels DROP CONSTRAINT IF EXISTS platform_channels_protocol_check;
ALTER TABLE platform_channels DROP CONSTRAINT IF EXISTS platform_channels_channel_type_check;
UPDATE platform_channels SET channel_type = 'openai' WHERE channel_type = 'openai_compatible';
UPDATE platform_channels SET channel_type = 'gemini' WHERE protocol = 'gemini' AND channel_type = 'openai';
UPDATE platform_channels SET channel_type = 'openai', protocol = 'openai' WHERE channel_type IN ('volcengine', 'doubao_video') OR protocol IN ('volcengine', 'doubao_video');
ALTER TABLE platform_channels ADD CONSTRAINT platform_channels_protocol_check CHECK (protocol IN ('openai', 'gemini', 'seedance', 'ark', 'deepgram'));
ALTER TABLE platform_channels ADD CONSTRAINT platform_channels_channel_type_check CHECK (channel_type IN ('openai', 'gemini', 'seedance', 'ark', 'deepgram'));
ALTER TABLE platform_channels DROP CONSTRAINT IF EXISTS platform_channels_capabilities_check;
ALTER TABLE platform_channels ADD CONSTRAINT platform_channels_capabilities_check CHECK (cardinality(capabilities) > 0 AND capabilities <@ ARRAY['text', 'video-analysis', 'image', 'audio', 'video', 'transcription']::text[]);
ALTER TABLE platform_channels DROP CONSTRAINT IF EXISTS platform_channels_priority_check;
ALTER TABLE platform_channels ADD CONSTRAINT platform_channels_priority_check CHECK (priority BETWEEN 0 AND 1000);
ALTER TABLE platform_channels DROP CONSTRAINT IF EXISTS platform_channels_weight_check;
ALTER TABLE platform_channels ADD CONSTRAINT platform_channels_weight_check CHECK (weight BETWEEN 1 AND 1000);
UPDATE platform_channels
SET model_capabilities = COALESCE((SELECT jsonb_object_agg(model, capabilities) FROM unnest(models) AS model), '{}')
WHERE model_capabilities = '{}'::jsonb;

CREATE INDEX IF NOT EXISTS platform_channels_enabled_idx ON platform_channels (enabled);
CREATE INDEX IF NOT EXISTS platform_channels_routing_idx ON platform_channels (enabled, priority DESC);

CREATE TABLE IF NOT EXISTS system_prompt_templates (
    key VARCHAR(80) PRIMARY KEY,
    name VARCHAR(80) NOT NULL,
    scope VARCHAR(32) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    built_in BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO system_prompt_templates (key, name, scope, description, content, enabled, built_in, sort_order) VALUES
('image.default', '生图默认追加提示词', 'image', '普通生图和参考图生图时默认追加到用户提示词后。', '', FALSE, TRUE, 10),
('image.competitor_remix', '竞品复刻提示词', 'image', '一键竞品复刻时使用：区分竞品图和我的商品图角色。', '参考图 1 是竞品图：只参考它的构图、版式、背景、光影、促销氛围、卖点表达方式。\n参考图 2 是我的商品图：最终图片中的商品主体只能来自参考图 2。\n\n请生成一张新的电商主图：\n- 保持参考图 2 商品的真实外观、颜色、形状和材质；\n- 学习参考图 1 的画面结构、商业海报风格、视觉层级和促销氛围；\n- 不要复制参考图 1 的商品主体；\n- 不要复制参考图 1 的品牌、logo、店铺名、价格、二维码、水印；\n- 不要照搬参考图 1 的具体文字；\n- 可根据参考图 1 的排版风格重写类似卖点文案；\n- 画面比例和输出尺寸必须遵循用户选择的尺寸。', TRUE, TRUE, 20),
('video.default', '视频生成默认追加提示词', 'video', '视频工作台生成时默认追加到用户提示词后。', '', FALSE, TRUE, 30),
('video.analysis', '视频理解默认提示词', 'video-analysis', '视频理解、分镜反推等分析任务的默认提示词。', '', FALSE, TRUE, 40),
('audio.default', '音频生成默认追加提示词', 'audio', '音频生成时默认追加到用户提示词后。', '', FALSE, TRUE, 50)
ON CONFLICT (key) DO NOTHING;

DELETE FROM system_prompt_templates WHERE key='image.aspect_ratio_layout';

CREATE INDEX IF NOT EXISTS system_prompt_templates_scope_idx ON system_prompt_templates (scope, sort_order);

CREATE TABLE IF NOT EXISTS credit_precision (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    scale INTEGER NOT NULL
);
INSERT INTO credit_precision (singleton, scale) VALUES (TRUE, 1) ON CONFLICT (singleton) DO NOTHING;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM credit_precision WHERE singleton = TRUE AND scale = 1) THEN
        UPDATE credit_accounts SET balance = balance * 10;
        UPDATE credit_ledger SET amount = amount * 10, balance_after = balance_after * 10;
        UPDATE pricing_rules SET credits = credits * 10, unit_credits = unit_credits * 10;
        UPDATE pricing_rules
        SET conditions = jsonb_set(
            conditions,
            '{videoTiers}',
            COALESCE((
                SELECT jsonb_agg(jsonb_set(tier, '{credits}', to_jsonb((tier->>'credits')::numeric * 10), TRUE))
                FROM jsonb_array_elements(conditions->'videoTiers') AS tier
            ), '[]'::jsonb)
        )
        WHERE jsonb_typeof(conditions->'videoTiers') = 'array';
        UPDATE generation_orders SET credits = credits * 10;
        UPDATE credit_precision SET scale = 10 WHERE singleton = TRUE;
    END IF;
END $$;
