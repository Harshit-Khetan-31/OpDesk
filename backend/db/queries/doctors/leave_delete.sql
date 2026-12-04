-- doctors/leave_delete. Params: $1 doctor id, $2 leave id. Returns the id when a row was deleted.
delete from doctor_leaves
 where doctor_id = $1 and id = $2
returning id::text;
