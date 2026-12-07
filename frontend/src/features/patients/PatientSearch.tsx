"use client";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { patients } from "@/lib/api/endpoints";
import type { PatientListItem } from "@/lib/api/types";
import { ageFrom, GENDER_LABEL, maskPhone } from "@/lib/format";
import { useDebounced } from "@/lib/useDebounced";

const MATCH: Record<NonNullable<PatientListItem["match"]>, { label: string; tone: "tide" | "moss" | "saffron" }> = {
  mrn: { label: "MRN", tone: "moss" },
  phone: { label: "Phone", tone: "moss" },
  name: { label: "Name", tone: "tide" },
  similar: { label: "Similar name", tone: "saffron" },
};

export function usePatientSearch(q: string, limit = 25) {
  return useInfiniteQuery({
    queryKey: ["patients", "search", q, limit],
    queryFn: ({ pageParam }) => patients.search(q, pageParam, limit),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: q.length !== 1,
  });
}

export function PatientSearch() {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 250);
  const router = useRouter();
  const query = usePatientSearch(q);
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];
  const similarOnly = rows.length > 0 && rows.every((r) => r.match === "similar");

  return (
    <div className="flex flex-col gap-4">
      <div className="relative max-w-xl">
        <MagnifyingGlass size={18} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden />
        <label htmlFor="patient-q" className="sr-only">Search patients</label>
        <Input
          id="patient-q"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Name, MRN (OPD-000214) or mobile number"
          className="h-11 pl-10 text-lead"
          autoComplete="off"
        />
      </div>
      {similarOnly && (
        <p role="status" className="text-body text-ink-2">
          No name contains “{q}”. Showing <span className="font-medium text-saffron-text">similar spellings</span>.
        </p>
      )}

      {query.isPending && q.length !== 1 ? (
        <div className="rounded-lg bg-raised shadow-hair"><SkeletonRows rows={8} cols={5} /></div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : q.length === 1 ? (
        <p role="status" className="text-body text-ink-3">Type at least 2 characters.</p>
      ) : rows.length === 0 ? (
        <div className="rounded-lg bg-raised shadow-hair">
          <EmptyState title={q ? "No patient matches" : "No patients registered yet"} action={<ButtonLink href="/app/patients/new" variant="primary" size="sm">Register patient</ButtonLink>}>
            {q ? "Check the spelling or search by mobile number. New patient? Register them first." : "Register the first patient to start the register."}
          </EmptyState>
        </div>
      ) : (
        <Table aria-label="Patients">
          <thead>
            <tr>
              <Th className="w-36">MRN</Th>
              <Th>Name</Th>
              <Th className="w-24">Age · sex</Th>
              <Th className="hidden w-36 md:table-cell">Mobile</Th>
              <Th className="hidden w-32 md:table-cell">City</Th>
              {q && <Th className="w-32">Matched on</Th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <Tr key={p.id} className="cursor-pointer" onClick={() => router.push(`/app/patients/${p.id}`)}>
                <Td className="font-mono text-ink-2">{p.mrn}</Td>
                <Td>
                  <Link href={`/app/patients/${p.id}`} className="font-medium hover:underline underline-offset-4" onClick={(e) => e.stopPropagation()}>
                    {p.fullName}
                  </Link>
                </Td>
                <Td className="tabular-nums text-ink-2">{ageFrom(p.dateOfBirth)} · {GENDER_LABEL[p.gender]}</Td>
                <Td className="hidden font-mono text-ink-2 md:table-cell">{maskPhone(p.phone)}</Td>
                <Td className="hidden text-ink-2 md:table-cell">{p.city ?? "—"}</Td>
                {q && <Td>{p.match && <Badge tone={MATCH[p.match].tone}>{MATCH[p.match].label}</Badge>}</Td>}
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {query.hasNextPage && (
        <div className="flex justify-center">
          <Button onClick={() => query.fetchNextPage()} loading={query.isFetchingNextPage}>Load more</Button>
        </div>
      )}
    </div>
  );
}
