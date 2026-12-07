-- consultations/lab_order_create: open a lab order for a consultation.
-- Params: $1 clinic, $2 consultation. Returns the new order.
insert into lab_orders (clinic_id, consultation_id) values ($1, $2)
returning id::text, status::text, ordered_at;
