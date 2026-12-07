"use client";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Input } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/States";
import { catalog } from "@/lib/api/endpoints";
import type { IcdItem, Medicine } from "@/lib/api/types";
import { useDebounced } from "@/lib/useDebounced";

/** A search box with a result list that opens under it. `onPick` receives the chosen row. */
function Picker<T>({
  id, label, placeholder, results, loading, render, onPick, onQuery,
}: {
  id: string; label: string; placeholder: string; results: T[] | undefined; loading: boolean;
  render: (r: T) => React.ReactNode; onPick: (r: T) => void; onQuery: (q: string) => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">{label}</label>
      <MagnifyingGlass size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input
        id={id}
        value={text}
        placeholder={placeholder}
        autoComplete="off"
        className="pl-9"
        onChange={(e) => { setText(e.target.value); onQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          // Enter picks the first match, so a diagnosis or medicine can be added without the mouse.
          if (e.key === "Enter" && results && results.length > 0 && text.trim()) {
            e.preventDefault();
            onPick(results[0]!);
            setText("");
            onQuery("");
            setOpen(false);
          }
        }}
      />
      {open && text.trim().length >= 1 && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-sm border border-rule bg-raised shadow-lift" role="listbox" aria-label={label}>
          {loading && <li className="px-3 py-2"><Skeleton className="w-40" /></li>}
          {!loading && results?.length === 0 && <li className="px-3 py-2 text-body text-ink-2">No match.</li>}
          {results?.map((r, i) => (
            <li key={i} role="option" aria-selected={false}>
              <button type="button" className="block w-full px-3 py-2 text-left text-body hover:bg-sunk focus:bg-sunk focus:outline-none"
                onClick={() => { onPick(r); setText(""); onQuery(""); setOpen(false); }}>
                {render(r)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function IcdPicker({ onPick }: { onPick: (i: IcdItem) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 200);
  const res = useQuery({ queryKey: ["catalog", "icd", dq], queryFn: () => catalog.icd(dq), select: (d) => d.items, enabled: dq.length > 0 });
  return (
    <Picker id="icd-q" label="Search diagnoses" placeholder="Search a diagnosis or ICD code (fever, J06)" results={res.data} loading={res.isFetching}
      onQuery={setQ} onPick={onPick} render={(r) => <><span className="font-mono text-ink-2">{r.code}</span> <span className="text-ink">{r.title}</span></>} />
  );
}

export function MedicinePicker({ onPick }: { onPick: (m: Medicine) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 200);
  const res = useQuery({ queryKey: ["catalog", "medicines", dq], queryFn: () => catalog.medicines(dq), select: (d) => d.items, enabled: dq.length > 0 });
  return (
    <Picker id="med-q" label="Search medicines" placeholder="Add a medicine (brand or generic name)" results={res.data} loading={res.isFetching}
      onQuery={setQ} onPick={onPick}
      render={(m) => <><span className="font-medium text-ink">{m.brandName}</span> <span className="text-ink-2">{m.genericName} {m.strength} · {m.form}</span></>} />
  );
}
