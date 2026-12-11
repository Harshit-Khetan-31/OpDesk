"use client";
import { Plus, X } from "@phosphor-icons/react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import type { ScheduleBlock } from "@/lib/api/types";

/** Monday first, as a clinic roster reads. weekday 0 = Sunday (the API's numbering). */
const ORDER = [
  { weekday: 1, name: "Monday" },
  { weekday: 2, name: "Tuesday" },
  { weekday: 3, name: "Wednesday" },
  { weekday: 4, name: "Thursday" },
  { weekday: 5, name: "Friday" },
  { weekday: 6, name: "Saturday" },
  { weekday: 0, name: "Sunday" },
];

const MORNING = { startTime: "10:00", endTime: "13:00" };
const EVENING = { startTime: "17:00", endTime: "20:00" };

/** A message for the first problem in the blocks, or null. Mirrors the API rules so the form can say it before sending. */
export function scheduleProblem(blocks: ScheduleBlock[]): string | null {
  if (blocks.length > 28) return "At most 28 sessions a week.";
  for (const b of blocks) {
    if (!b.startTime || !b.endTime) return "Fill in the start and end time of every session.";
    if (b.endTime <= b.startTime) return "A session must end after it starts.";
  }
  for (const d of ORDER) {
    const day = blocks.filter((b) => b.weekday === d.weekday).sort((x, y) => x.startTime.localeCompare(y.startTime));
    for (let i = 1; i < day.length; i++) {
      if (day[i]!.startTime < day[i - 1]!.endTime) return `${d.name} has two sessions that overlap.`;
    }
  }
  return null;
}

export function ScheduleEditor({ value, onChange, disabled }: { value: ScheduleBlock[]; onChange: (b: ScheduleBlock[]) => void; disabled?: boolean }) {
  const add = (weekday: number, t = MORNING) => onChange([...value, { weekday, ...t }]);
  const remove = (i: number) => onChange(value.filter((_, j) => j !== i));
  const edit = (i: number, patch: Partial<ScheduleBlock>) => onChange(value.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const preset = (weekdays: number[], times: { startTime: string; endTime: string }[]) =>
    onChange(weekdays.flatMap((weekday) => times.map((t) => ({ weekday, ...t }))));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-caption text-ink-3">Quick fill</span>
        <Button size="sm" disabled={disabled} onClick={() => preset([1, 2, 3, 4, 5, 6], [MORNING])}>Mon–Sat mornings</Button>
        <Button size="sm" disabled={disabled} onClick={() => preset([1, 2, 3, 4, 5, 6], [MORNING, EVENING])}>Mon–Sat mornings and evenings</Button>
        <Button size="sm" variant="ghost" disabled={disabled || value.length === 0} onClick={() => onChange([])}>Clear</Button>
      </div>
      <ul className="divide-y divide-rule rounded-sm border border-rule" aria-label="Weekly sessions">
        {ORDER.map((d) => {
          const rows = value.map((b, i) => ({ b, i })).filter((r) => r.b.weekday === d.weekday);
          return (
            <li key={d.weekday} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-start sm:gap-3">
              <span className="shrink-0 text-body font-medium text-ink-2 sm:w-24 sm:pt-2">{d.name}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                {rows.length === 0 && <span className="text-body text-ink-3 sm:pt-2">No session</span>}
                {rows.map(({ b, i }) => (
                  <div key={i} className="flex items-center gap-2">
                    <Input type="time" aria-label={`${d.name} start time`} className="min-w-0 flex-1 font-mono sm:w-32 sm:flex-none" value={b.startTime} disabled={disabled}
                      onChange={(e) => edit(i, { startTime: e.target.value })} />
                    <span className="text-ink-3" aria-hidden>to</span>
                    <Input type="time" aria-label={`${d.name} end time`} className="min-w-0 flex-1 font-mono sm:w-32 sm:flex-none" value={b.endTime} disabled={disabled}
                      onChange={(e) => edit(i, { endTime: e.target.value })} />
                    <Button size="sm" variant="ghost" aria-label={`Remove ${d.name} session`} disabled={disabled} onClick={() => remove(i)}>
                      <X size={16} aria-hidden />
                    </Button>
                  </div>
                ))}
              </div>
              <Button size="sm" variant="ghost" disabled={disabled} className="self-start" icon={<Plus size={14} aria-hidden />}
                onClick={() => add(d.weekday, rows.length ? EVENING : MORNING)}>
                Session
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
