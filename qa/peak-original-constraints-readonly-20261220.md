# Peak original schema constraints (read-only)

Source: existing imperial-compass-dev PG catalog, 2026-12-20. No player data included. This is a forensic reference, not an executable migration.

| Table | Constraint | Definition |
|---|---|---|
| `farm_v2_rank.achievement_defs` | `achievement_defs_achievement_key_check` | `CHECK ((achievement_key ~ '^[A-Za-z0-9._-]{1,100}$'::text))` |
| `farm_v2_rank.achievement_defs` | `achievement_defs_pkey` | `PRIMARY KEY (achievement_key)` |
| `farm_v2_rank.achievement_facts` | `achievement_facts_achievement_key_fkey` | `FOREIGN KEY (achievement_key) REFERENCES farm_v2_rank.achievement_defs(achievement_key)` |
| `farm_v2_rank.achievement_facts` | `achievement_facts_member_id_fkey` | `FOREIGN KEY (member_id) REFERENCES farm_v2_rank.participants(member_id)` |
| `farm_v2_rank.achievement_facts` | `achievement_facts_pkey` | `PRIMARY KEY (member_id, achievement_key)` |
| `farm_v2_rank.achievement_facts` | `achievement_facts_source_key_check` | `CHECK ((source_key ~ '^[A-Za-z0-9:._/-]{1,160}$'::text))` |
| `farm_v2_rank.achievement_facts` | `achievement_facts_source_key_key` | `UNIQUE (source_key)` |
| `farm_v2_rank.achievement_reward_outbox` | `achievement_reward_outbox_delivery_key_key` | `UNIQUE (delivery_key)` |
| `farm_v2_rank.achievement_reward_outbox` | `achievement_reward_outbox_payload_check` | `CHECK (((jsonb_typeof(payload) = 'object'::text) AND (payload <> '{}'::jsonb)))` |
| `farm_v2_rank.achievement_reward_outbox` | `achievement_reward_outbox_pkey` | `PRIMARY KEY (recipient, achievement_key)` |
| `farm_v2_rank.achievement_reward_outbox` | `achievement_reward_outbox_recipient_achievement_key_fkey` | `FOREIGN KEY (recipient, achievement_key) REFERENCES farm_v2_rank.achievements(member_id, achievement_key)` |
| `farm_v2_rank.achievements` | `achievements_achievement_key_place_key` | `UNIQUE (achievement_key, place)` |
| `farm_v2_rank.achievements` | `achievements_earned_at_check` | `CHECK (isfinite(earned_at))` |
| `farm_v2_rank.achievements` | `achievements_member_id_achievement_key_fkey` | `FOREIGN KEY (member_id, achievement_key) REFERENCES farm_v2_rank.achievement_facts(member_id, achievement_key)` |
| `farm_v2_rank.achievements` | `achievements_pkey` | `PRIMARY KEY (member_id, achievement_key)` |
| `farm_v2_rank.achievements` | `achievements_place_check` | `CHECK ((place > 0))` |
| `farm_v2_rank.control` | `control_pkey` | `PRIMARY KEY (singleton)` |
| `farm_v2_rank.control` | `control_singleton_check` | `CHECK (singleton)` |
| `farm_v2_rank.participants` | `participants_pkey` | `PRIMARY KEY (member_id)` |
| `farm_v2_rank.peak_capture_control` | `peak_capture_control_check` | `CHECK (((NOT capture_enabled) OR (go_live_at IS NOT NULL)))` |
| `farm_v2_rank.peak_capture_control` | `peak_capture_control_go_live_at_check` | `CHECK (((go_live_at IS NULL) OR isfinite(go_live_at)))` |
| `farm_v2_rank.peak_capture_control` | `peak_capture_control_pkey` | `PRIMARY KEY (singleton)` |
| `farm_v2_rank.peak_capture_control` | `peak_capture_control_singleton_check` | `CHECK (singleton)` |
| `farm_v2_rank.reward_mail_control` | `reward_mail_control_check` | `CHECK (((NOT send_enabled) OR claim_enabled))` |
| `farm_v2_rank.reward_mail_control` | `reward_mail_control_pkey` | `PRIMARY KEY (singleton)` |
| `farm_v2_rank.reward_mail_control` | `reward_mail_control_singleton_check` | `CHECK (singleton)` |
| `farm_v2_rank.reward_mail_grants` | `reward_mail_grants_attachment_id_fkey` | `FOREIGN KEY (attachment_id) REFERENCES core.mail_attachments(id) ON DELETE RESTRICT` |
| `farm_v2_rank.reward_mail_grants` | `reward_mail_grants_bundle_check` | `CHECK ((jsonb_typeof(bundle) = 'object'::text))` |
| `farm_v2_rank.reward_mail_grants` | `reward_mail_grants_delivery_key_fkey` | `FOREIGN KEY (delivery_key) REFERENCES farm_v2_rank.reward_mail_intents(delivery_key) ON DELETE RESTRICT` |
| `farm_v2_rank.reward_mail_grants` | `reward_mail_grants_delivery_key_key` | `UNIQUE (delivery_key)` |
| `farm_v2_rank.reward_mail_grants` | `reward_mail_grants_pkey` | `PRIMARY KEY (attachment_id)` |
| `farm_v2_rank.reward_mail_grants` | `reward_mail_grants_recipient_fkey` | `FOREIGN KEY (recipient) REFERENCES farm_v2_rank.participants(member_id)` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_available_at_check` | `CHECK (isfinite(available_at))` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_body_check` | `CHECK (((char_length(body) >= 1) AND (char_length(body) <= 8000)))` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_bundle_check` | `CHECK (((jsonb_typeof(bundle) = 'object'::text) AND (bundle <> '{}'::jsonb)))` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_delivery_key_check` | `CHECK ((char_length(delivery_key) <= 180))` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_mail_kind_check` | `CHECK ((mail_kind = ANY (ARRAY['ranking_reward'::text, 'achievement_reward'::text])))` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_pkey` | `PRIMARY KEY (delivery_key)` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_recipient_fkey` | `FOREIGN KEY (recipient) REFERENCES farm_v2_rank.participants(member_id)` |
| `farm_v2_rank.reward_mail_intents` | `reward_mail_intents_subject_check` | `CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 160)))` |
| `farm_v2_rank.reward_mail_rights` | `reward_mail_rights_asset_key_check` | `CHECK ((asset_key = ANY (ARRAY['badge'::text, 'limitedDecoration'::text, 'randomMysticPotVoucher'::text, 'randomEarthPotVoucher'::text, 'randomHeavenPotVoucher'::text])))` |
| `farm_v2_rank.reward_mail_rights` | `reward_mail_rights_delivery_key_fkey` | `FOREIGN KEY (delivery_key) REFERENCES farm_v2_rank.reward_mail_grants(delivery_key) ON DELETE RESTRICT` |
| `farm_v2_rank.reward_mail_rights` | `reward_mail_rights_detail_check` | `CHECK ((jsonb_typeof(detail) = 'object'::text))` |
| `farm_v2_rank.reward_mail_rights` | `reward_mail_rights_pkey` | `PRIMARY KEY (delivery_key, asset_key)` |
| `farm_v2_rank.reward_mail_rights` | `reward_mail_rights_quantity_check` | `CHECK (((quantity >= 1) AND (quantity <= 2)))` |
| `farm_v2_rank.reward_mail_rights` | `reward_mail_rights_recipient_fkey` | `FOREIGN KEY (recipient) REFERENCES farm_v2_rank.participants(member_id)` |