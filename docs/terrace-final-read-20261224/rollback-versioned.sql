-- After restoring the previous Farm alias, the old functions already remain intact.
DROP FUNCTION IF EXISTS farm_v2_terrace.read_grid_display_v2(uuid);
DROP FUNCTION IF EXISTS farm_v2_terrace.read_grid_boards_status_v2(uuid);
DROP FUNCTION IF EXISTS farm_v2_terrace.read_native_seat_power_preview_v1(uuid,timestamptz);
