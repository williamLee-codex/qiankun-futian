-- Disposable fixtures: just the relation columns and identities needed by the verbatim Platform reader.
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE SCHEMA core;
CREATE TABLE core.users(id uuid PRIMARY KEY,auth_user_id uuid UNIQUE NOT NULL REFERENCES auth.users);
CREATE TABLE core.wallets(id uuid PRIMARY KEY,user_id uuid UNIQUE NOT NULL REFERENCES core.users);
CREATE TABLE core.wallet_ledgers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),wallet_id uuid NOT NULL REFERENCES core.wallets,currency_type text NOT NULL,entry_type text NOT NULL,amount bigint NOT NULL);
