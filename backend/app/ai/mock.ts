// AI_MODE=mock: prepared questions with prepared SQL, so the whole feature works without an API key.
export interface Canned { question: string; keywords: string[][]; sql: string }

export const CANNED: Canned[] = [
  { question: 'Which doctor had the most completed visits last month?', keywords: [['doctor', 'most', 'complet'], ['busiest', 'doctor']],
    sql: `select d.doctor_name, count(*) as completed_visits from ai_appointments a join ai_doctors d on d.doctor_id = a.doctor_id where a.status = 'completed' and a.visit_date >= date_trunc('month', current_date - interval '1 month') and a.visit_date < date_trunc('month', current_date) group by d.doctor_name order by completed_visits desc limit 10` },
  { question: 'What is the no-show rate for each weekday?', keywords: [['no-show', 'weekday'], ['no show', 'weekday'], ['noshow', 'day']],
    sql: `select iso_weekday, round(100.0 * count(*) filter (where status = 'no_show') / count(*), 1) as no_show_pct from ai_appointments where status in ('completed', 'no_show') group by iso_weekday order by iso_weekday` },
  { question: 'How much money did we collect each day over the last 30 days?', keywords: [['collect', 'day'], ['money', 'day'], ['revenue', 'day'], ['collect', '30']],
    sql: `select paid_on, sum(amount) as collected from ai_payments where paid_on >= current_date - 29 group by paid_on order by paid_on` },
  { question: 'What are the most common diagnoses this year?', keywords: [['diagnos'], ['common', 'disease'], ['illness']],
    sql: `select diagnosis, count(*) as cases from ai_diagnoses where visit_date >= date_trunc('year', current_date) group by diagnosis order by cases desc limit 10` },
  { question: 'How many beds are occupied right now in each ward?', keywords: [['bed'], ['ward'], ['occup']],
    sql: `select ward, count(*) as occupied from ai_beds where is_current group by ward order by ward` },
  { question: 'How much is still unpaid, by invoice status?', keywords: [['unpaid'], ['outstanding'], ['due'], ['owed']],
    sql: `select status, count(*) as invoices, sum(due) as amount_due from ai_revenue where due > 0 group by status order by amount_due desc` },
  { question: 'Which hour of the day is busiest?', keywords: [['hour'], ['busiest', 'time']],
    sql: `select hour, count(*) as visits from ai_appointments where status in ('completed', 'no_show') group by hour order by hour` },
  { question: 'What is the average waiting time for each doctor?', keywords: [['wait'], ['waiting']],
    sql: `select d.doctor_name, round(avg(a.wait_minutes), 1) as avg_wait_minutes from ai_appointments a join ai_doctors d on d.doctor_id = a.doctor_id where a.wait_minutes is not null group by d.doctor_name order by avg_wait_minutes desc limit 10` },
];
export const SUGGESTIONS = CANNED.slice(0, 6).map((c) => c.question);

export function mockSql(question: string): string | null {
  const q = question.toLowerCase().replace(/\s+/g, ' ').trim();
  const exact = CANNED.find((c) => c.question.toLowerCase() === q);
  if (exact) return exact.sql;
  let best: { sql: string; score: number } | null = null;
  for (const c of CANNED) for (const set of c.keywords) {
    if (set.every((k) => q.includes(k)) && (!best || set.length > best.score)) best = { sql: c.sql, score: set.length };
  }
  return best?.sql ?? null;
}
