-- doctors/schedule_delete: step 1 of replacing a weekly schedule (same transaction as the inserts).
-- Params: $1 doctor id.
delete from doctor_schedules where doctor_id = $1;
