-- consultations/prescription_items_delete: drop the old lines before the new ones are written (same transaction).
-- Params: $1 prescription id.
delete from prescription_items where prescription_id = $1;
