// AI_MODE=live: the model writes the SQL. Its answer is only ever a string that goes through checkSql() and the
// read-only database role, exactly like the mock SQL. The question goes in the user turn; the schema and rules in
// the system prompt.
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../config/env.js';

const SCHEMA = `ai_appointments(appointment_id, doctor_id, patient_id, visit_date date, iso_weekday int 1=Mon, hour int, token_no, status text [booked, checked_in, in_consultation, completed, cancelled, no_show], source text, wait_minutes numeric, consult_minutes numeric)
ai_doctors(doctor_id, doctor_name, department, consultation_fee numeric, slot_minutes, experience_years)
ai_patients(patient_id, gender, age_years int, blood_group, registered_on date)
ai_diagnoses(appointment_id, visit_date date, doctor_id, patient_id, icd_code, diagnosis, chapter, is_primary bool)
ai_revenue(invoice_id, patient_id, status text, issued_on date, kind text [opd, ipd, other], subtotal, discount, tax, total, paid, due)
ai_payments(payment_id, invoice_id, amount numeric, method text [cash, upi, card, insurance], paid_on date)
ai_beds(admission_id, ward, ward_type, bed_code, daily_rate, patient_id, doctor_id, admitted_on date, discharged_on date, is_current bool)`;

const SYSTEM = `You write one PostgreSQL SELECT statement that answers a question about a clinic's data.
Use ONLY these views (they hold no names, phones or addresses):
${SCHEMA}
Rules: one statement; SELECT or WITH only; reference only the ai_* views above; use JOIN, never comma joins; end with LIMIT 500 or less; use current_date for relative dates ("last month" = date_trunc('month', current_date - interval '1 month') up to date_trunc('month', current_date)); no comments. Money columns are rupees. Reply with ONLY the SQL, no explanation. If the question cannot be answered with these views, reply with exactly: CANNOT_ANSWER`;

export async function liveSql(question: string): Promise<string | null> {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const res = await client.messages.create({
    model: env.ANTHROPIC_MODEL ?? 'claude-opus-5-5',
    max_tokens: 1000,
    system: SYSTEM,
    messages: [{ role: 'user', content: question }],
  });
  const block = res.content.find((b) => b.type === 'text');
  const text = block && block.type === 'text' ? block.text.trim() : '';
  if (!text || text.includes('CANNOT_ANSWER')) return null;
  return text.replace(/^```(?:sql)?\s*/i, '').replace(/```\s*$/, '').trim();
}
