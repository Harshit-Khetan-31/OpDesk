"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlus } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, Select } from "@/components/ui/Field";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/States";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { ROLE_LABEL, useSession } from "@/features/auth/useSession";
import { isApiError } from "@/lib/api/client";
import { staff } from "@/lib/api/endpoints";
import { formatDate } from "@/lib/format";

const Schema = z.object({
  fullName: z.string().trim().min(2, "Enter the full name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  role: z.enum(["admin", "receptionist"]),
  phone: z.string().trim().regex(/^([6-9][0-9]{9})?$/, "Enter a 10-digit mobile number"),
  password: z.string().min(8, "Use at least 8 characters").max(72),
});
type V = z.infer<typeof Schema>;

function AddStaff({ open, onOpenChange, canMakeAdmin }: { open: boolean; onOpenChange: (o: boolean) => void; canMakeAdmin: boolean }) {
  const qc = useQueryClient();
  const { register, handleSubmit, setError, reset, formState } = useForm<V>({
    resolver: zodResolver(Schema),
    defaultValues: { fullName: "", email: "", role: "receptionist", phone: "", password: "" },
  });
  const { errors, isSubmitting } = formState;
  async function submit(v: V) {
    try {
      await staff.create({ fullName: v.fullName, email: v.email, role: v.role, password: v.password, ...(v.phone ? { phone: v.phone } : {}) });
      qc.invalidateQueries({ queryKey: ["staff"] });
      toast.success(`${v.fullName} added`);
      reset();
      onOpenChange(false);
    } catch (e) {
      if (isApiError(e, "conflict")) setError("email", { message: "This email already has an account." });
      else setError("root", { message: isApiError(e) ? e.message : "Couldn't add the staff member." });
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add staff member" description="They sign in with the clinic address, this email and the password you set.">
      <form onSubmit={handleSubmit(submit)} noValidate className="flex flex-col gap-4">
        <Field label="Full name" htmlFor="s-name" error={errors.fullName?.message}><Input id="s-name" {...register("fullName")} /></Field>
        <Field label="Email" htmlFor="s-email" error={errors.email?.message}><Input id="s-email" type="email" {...register("email")} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Role" htmlFor="s-role">
            <Select id="s-role" {...register("role")}>
              <option value="receptionist">Reception</option>
              {canMakeAdmin && <option value="admin">Admin</option>}
            </Select>
          </Field>
          <Field label="Mobile" htmlFor="s-phone" optional error={errors.phone?.message}><Input id="s-phone" className="font-mono" inputMode="numeric" {...register("phone")} /></Field>
        </div>
        <Field label="Password" htmlFor="s-pw" error={errors.password?.message} hint="At least 8 characters"><Input id="s-pw" type="password" autoComplete="new-password" {...register("password")} /></Field>
        {errors.root?.message && <p role="alert" className="rounded-sm bg-oxblood-wash px-3 py-2 text-body text-oxblood">{errors.root.message}</p>}
        <div className="flex justify-end gap-2 border-t border-rule pt-4">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={isSubmitting}>Add staff member</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function StaffList() {
  const { data: s } = useSession();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [deactivating, setDeactivating] = useState<{ id: string; name: string } | null>(null);
  const q = useQuery({ queryKey: ["staff"], queryFn: () => staff.list(), select: (d) => d.items });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => staff.update(id, { isActive }),
    onSuccess: (m) => { qc.invalidateQueries({ queryKey: ["staff"] }); toast.success(`${m.fullName} ${m.isActive ? "reactivated" : "deactivated"}`); },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't change the account."),
  });
  const isOwner = s?.user.role === "owner";

  return (
    <>
      <PageHeader title="Staff" sub="Reception and admin accounts. Doctors are managed on the Doctors page."
        actions={<Button variant="primary" icon={<UserPlus size={16} aria-hidden />} onClick={() => setAdding(true)}>Add staff member</Button>} />
      {q.isPending ? <div className="rounded-lg bg-raised shadow-hair"><SkeletonRows rows={6} cols={5} /></div>
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
        : q.data.length === 0 ? <div className="rounded-lg bg-raised shadow-hair"><EmptyState title="No staff yet">Reception and admin accounts you add appear here.</EmptyState></div>
        : (
          <Table aria-label="Staff">
            <thead><tr><Th>Name</Th><Th className="hidden md:table-cell">Email</Th><Th>Role</Th><Th className="hidden lg:table-cell">Last sign-in</Th><Th className="text-right">Account</Th></tr></thead>
            <tbody>
              {q.data.map((m) => {
                const locked = m.id === s?.user.id || m.role === "owner" || (m.role === "admin" && !isOwner);
                return (
                  <Tr key={m.id}>
                    <Td className="font-medium">{m.fullName}</Td>
                    <Td className="hidden text-ink-2 md:table-cell">{m.email}</Td>
                    <Td>{ROLE_LABEL[m.role]}</Td>
                    <Td className="hidden text-ink-2 lg:table-cell">{m.lastLoginAt ? formatDate(m.lastLoginAt) : "Never"}</Td>
                    <Td className="text-right">
                      {m.isActive ? <Badge tone="moss">Active</Badge> : <Badge tone="muted">Inactive</Badge>}
                      {!locked && (
                        <Button size="sm" variant={m.isActive ? "danger" : "secondary"} className="ml-2" loading={toggle.isPending && toggle.variables?.id === m.id}
                          onClick={() => (m.isActive ? setDeactivating({ id: m.id, name: m.fullName }) : toggle.mutate({ id: m.id, isActive: true }))}>
                          {m.isActive ? "Deactivate" : "Reactivate"}
                        </Button>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      <Dialog open={!!deactivating} onOpenChange={(o) => !o && setDeactivating(null)} title={`Deactivate ${deactivating?.name ?? ""}?`}
        description="They are signed out of every request at once and cannot sign in until you reactivate them." className="w-[min(440px,calc(100vw-32px))]">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeactivating(null)}>Keep active</Button>
          <Button variant="danger" onClick={() => { if (deactivating) toggle.mutate({ id: deactivating.id, isActive: false }); setDeactivating(null); }}>Deactivate</Button>
        </div>
      </Dialog>
      <AddStaff open={adding} onOpenChange={setAdding} canMakeAdmin={isOwner} />
    </>
  );
}
