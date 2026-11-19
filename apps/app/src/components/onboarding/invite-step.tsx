"use client";
import { ONBOARDING_DONE } from "@chizpa/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Loader2, UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authErrorCode } from "@/components/workspace/settings/auth-error";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { authClient } from "@/lib/auth-client";
import { StepShell } from "./step-shell";
import { useOnboardingNav } from "./use-onboarding";

interface Person {
  key: string;
  label: string;
  email: string;
  pending: boolean;
}

/**
 * Miembros e invitaciones pendientes del equipo, en una sola lista.
 * @param teamId Equipo.
 */
function useTeamPeople(teamId: string) {
  return useQuery({
    queryKey: ["team", teamId],
    queryFn: async () => {
      const { data, error } = await authClient.organization.getFullOrganization(
        { query: { organizationId: teamId } },
      );
      if (error) throw new Error(authErrorCode(error));
      return data;
    },
    select: (data): Person[] => [
      ...(data?.members ?? []).map((member) => ({
        key: member.id,
        label: member.user.name,
        email: member.user.email,
        pending: false,
      })),
      ...(data?.invitations ?? [])
        .filter((invitation) => invitation.status === "pending")
        .map((invitation) => ({
          key: invitation.id,
          label: invitation.email.split("@")[0] ?? invitation.email,
          email: invitation.email,
          pending: true,
        })),
    ],
  });
}

/**
 * Fila de una persona del equipo.
 * @param props Persona.
 */
function PersonRow({ person }: { person: Person }) {
  const t = useTranslations("onboarding.invite");
  return (
    <li className="flex items-center gap-3 px-2 py-1.5">
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold uppercase"
        aria-hidden
      >
        {person.label.charAt(0)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">
          {person.label}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {person.email}
        </span>
      </span>
      {person.pending ? (
        <span className="rounded-pill bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
          {t("pending")}
        </span>
      ) : null}
    </li>
  );
}

/**
 * Último paso: invitar compañeros (solo dueños y admins) y entrar al workspace.
 * @param props Marca, equipo y si el usuario puede invitar.
 */
export function InviteStep({
  brandId,
  teamId,
  canInvite,
}: {
  brandId: string;
  teamId: string;
  canInvite: boolean;
}) {
  const t = useTranslations("onboarding.invite");
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const { advance } = useOnboardingNav();
  const people = useTeamPeople(teamId);
  const [email, setEmail] = useState("");
  const [inviting, setInviting] = useState(false);
  const [finishing, setFinishing] = useState(false);

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    const target = email.trim();
    if (!target) return;
    setInviting(true);
    const { error } = await authClient.organization.inviteMember({
      email: target,
      role: "member",
      organizationId: teamId,
    });
    setInviting(false);
    if (error) return void toast.error(errorMessage(authErrorCode(error)));
    toast.success(t("sent", { email: target }));
    setEmail("");
    await queryClient.invalidateQueries({ queryKey: ["team", teamId] });
  }

  async function finish() {
    setFinishing(true);
    try {
      await advance(brandId, ONBOARDING_DONE);
    } catch (error) {
      toast.error(errorMessage(error));
      setFinishing(false);
    }
  }

  return (
    <StepShell
      title={t("title")}
      description={canInvite ? t("description") : t("readOnly")}
      width="md"
      visual={
        <span
          className="mb-2 flex size-14 items-center justify-center rounded-full bg-white text-primary shadow-sm"
          aria-hidden
        >
          <UsersRound size={26} />
        </span>
      }
    >
      <div className="flex flex-col gap-2 rounded-card bg-white p-2 shadow-sm">
        {canInvite ? (
          <form
            onSubmit={invite}
            className="flex items-center gap-1 rounded-pill border border-border bg-muted/40 p-1 focus-within:border-primary"
          >
            <Input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-label={t("emailLabel")}
              placeholder={t("placeholder")}
              className="h-9 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0"
            />
            <Button
              type="submit"
              variant="ghost"
              size="sm"
              disabled={!email.trim() || inviting}
              aria-busy={inviting}
            >
              {inviting ? t("sending") : t("invite")}
            </Button>
          </form>
        ) : null}
        {people.isPending ? (
          <Loader2
            size={18}
            aria-label={t("loading")}
            className="mx-auto my-3 animate-spin text-muted-foreground"
          />
        ) : null}
        <ul className="flex flex-col">
          {people.data?.map((person) => (
            <PersonRow key={person.key} person={person} />
          ))}
        </ul>
      </div>
      <div className="flex justify-end">
        <Button
          variant="gradient"
          onClick={finish}
          disabled={finishing}
          aria-busy={finishing}
        >
          {t("continue")}
          {finishing ? (
            <Loader2 size={16} aria-hidden className="animate-spin" />
          ) : (
            <ArrowRight size={16} aria-hidden />
          )}
        </Button>
      </div>
    </StepShell>
  );
}
