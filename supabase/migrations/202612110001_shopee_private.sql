-- Private application schema; password hashes and update-key hashes are never exposed to the Data API.
CREATE SCHEMA IF NOT EXISTS shopee_private;
REVOKE ALL ON SCHEMA shopee_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA shopee_private TO service_role;
CREATE TABLE IF NOT EXISTS shopee_private.household (
 id integer PRIMARY KEY CHECK(id=1),owner_password text NOT NULL,viewer_password text NOT NULL,upload_hash text,current_key text,content_hash text,source_account text,synced_at bigint,uploaded_at bigint,revision bigint NOT NULL DEFAULT 0,initialized_at bigint NOT NULL,legacy_viewer_enabled integer NOT NULL DEFAULT 1 CHECK(legacy_viewer_enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS shopee_private.site_users (
 id text PRIMARY KEY,username text NOT NULL UNIQUE,name text NOT NULL,password text NOT NULL,role text NOT NULL CHECK(role IN ('member','family')),active integer NOT NULL DEFAULT 1 CHECK(active IN (0,1)),created_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS shopee_private.sessions (token_hash text PRIMARY KEY,role text NOT NULL CHECK(role IN ('owner','viewer')),expires_at bigint NOT NULL,user_id text REFERENCES shopee_private.site_users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS shopee_private.login_limits(bucket text PRIMARY KEY,attempts integer NOT NULL,expires_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS shopee_private.shopee_accounts(id text PRIMARY KEY,label text NOT NULL,current_key text,content_hash text,synced_at bigint,uploaded_at bigint,order_count integer NOT NULL DEFAULT 0,revision bigint NOT NULL DEFAULT 0,active integer NOT NULL DEFAULT 1 CHECK(active IN (0,1)));
CREATE TABLE IF NOT EXISTS shopee_private.account_access(user_id text NOT NULL REFERENCES shopee_private.site_users(id) ON DELETE CASCADE,account_id text NOT NULL REFERENCES shopee_private.shopee_accounts(id) ON DELETE CASCADE,PRIMARY KEY(user_id,account_id));
CREATE TABLE IF NOT EXISTS shopee_private.upload_keys(id text PRIMARY KEY,label text NOT NULL,token_hash text NOT NULL UNIQUE,all_accounts integer NOT NULL DEFAULT 0 CHECK(all_accounts IN (0,1)),active integer NOT NULL DEFAULT 1 CHECK(active IN (0,1)),created_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS shopee_private.upload_access(key_id text NOT NULL REFERENCES shopee_private.upload_keys(id) ON DELETE CASCADE,account_id text NOT NULL REFERENCES shopee_private.shopee_accounts(id) ON DELETE CASCADE,PRIMARY KEY(key_id,account_id));
CREATE TABLE IF NOT EXISTS shopee_private.payment_instruments(id text PRIMARY KEY,method text NOT NULL,name text NOT NULL,active integer NOT NULL DEFAULT 1 CHECK(active IN (0,1)));
CREATE TABLE IF NOT EXISTS shopee_private.payment_annotations(account_id text NOT NULL REFERENCES shopee_private.shopee_accounts(id) ON DELETE CASCADE,order_id text NOT NULL,instrument_id text NOT NULL REFERENCES shopee_private.payment_instruments(id),PRIMARY KEY(account_id,order_id));
CREATE TABLE IF NOT EXISTS shopee_private.migration_manifest(id integer PRIMARY KEY CHECK(id=1),digest text NOT NULL,imported_at bigint NOT NULL,counts jsonb NOT NULL);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['household','site_users','sessions','login_limits','shopee_accounts','account_access','upload_keys','upload_access','payment_instruments','payment_annotations','migration_manifest'] LOOP
 EXECUTE format('ALTER TABLE shopee_private.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON shopee_private.%I FROM PUBLIC,anon,authenticated',t);
 EXECUTE format('GRANT ALL ON shopee_private.%I TO service_role',t);
 END LOOP;
END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA shopee_private REVOKE ALL ON TABLES FROM PUBLIC,anon,authenticated;
INSERT INTO storage.buckets(id,name,public) VALUES('shopee-spend-private','shopee-spend-private',false) ON CONFLICT(id) DO NOTHING;
