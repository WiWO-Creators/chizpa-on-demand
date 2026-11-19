"use client";
import {
  SCHEDULED_TASK_TEMPLATE_IDS,
  type ScheduledTaskTemplateId,
  type ScheduledTaskView,
} from "@chizpa/shared";
import cronstrue from "cronstrue/i18n";
import {
  CalendarClock,
  CalendarDays,
  ChartColumn,
  Clock,
  FileText,
  Lightbulb,
  ListChecks,
  Loader2,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  Search,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { useChat } from "@/components/workspace/chat/chat-context";
import { useWorkspace } from "@/components/workspace/context";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { cn } from "@/lib/cn";
import { useScheduledTasks } from "./use-scheduled-tasks";

const TEMPLATE_ICONS: Record<ScheduledTaskTemplateId, typeof CalendarDays> = {
  "weekly-social": CalendarDays,
  "ads-performance": ChartColumn,
  "weekly-report": ListChecks,
  "competitor-watch": Search,
  "weekly-blog": FileText,
  "trend-ideas": Lightbulb,
};
/** Locales de next-intl → locales de cronstrue. */
const CRON_LOCALES: Record<string, string> = { es: "es", en: "en", "pt-BR": "pt_BR" };
/** Origen del pedido enviado al chat, para marcarlo como "Iniciado en el chat". */
type StartedFrom = "new" | ScheduledTaskTemplateId;

/**
 * Horario legible de un cron en el idioma de la interfaz.
 * @param cron Cron de 5 campos.
 * @param locale Locale de next-intl.
 * @returns Descripción, o el cron tal cual si no se puede describir.
 */
function describeCron(cron: string, locale: string): string {
  try {
    return cronstrue.toString(cron, { locale: CRON_LOCALES[locale] ?? "en", use24HourTimeFormat: locale !== "en" });
  } catch {
    return cron;
  }
}

/**
 * Envía un pedido al chat y recuerda su origen mientras el agente trabaja.
 * @returns Origen activo y la función para iniciar.
 */
function useStartInChat() {
  const chat = useChat();
  const [startedFrom, setStartedFrom] = useState<StartedFrom | null>(null);
  const running = chat.state.running;
  const [wasRunning, setWasRunning] = useState(running);
  if (running !== wasRunning) {
    setWasRunning(running);
    if (!running) setStartedFrom(null);
  }
  const start = (from: StartedFrom, text: string) => {
    setStartedFrom(from);
    chat.send(text);
  };
  return { startedFrom: running ? startedFrom : null, start };
}

/** Indicador "Iniciado en el chat" con spinner. */
function StartedInChat() {
  const t = useTranslations("scheduledTasks");
  return (
    <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {t("startedInChat")}
      <Loader2 size={12} aria-hidden className="animate-spin" />
    </span>
  );
}

/**
 * Confirmación antes de borrar una tarea.
 * @param props Tarea a borrar (o `null` cerrado), confirmación y cierre.
 */
function DeleteTaskDialog({
  task,
  pending,
  onConfirm,
  onClose,
}: {
  task: ScheduledTaskView | null;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("scheduledTasks.delete");
  const tCommon = useTranslations("common");
  return (
    <Dialog open={task !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={t("title")} closeLabel={tCommon("close")} className="w-[min(92vw,28rem)]">
        <p className="mt-2 text-muted-foreground">{t("body", { name: task?.name ?? "" })}</p>
        <div className="mt-6 flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline">{tCommon("cancel")}</Button>
          </DialogClose>
          <Button variant="gradient" onClick={onConfirm} disabled={pending}>
            {pending && <Loader2 size={16} aria-hidden className="animate-spin" />}
            {t("confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Tarjeta de una tarea con su estado, horario y menú de acciones.
 * @param props Tarea y acciones.
 */
function TaskCard({
  task,
  onRunNow,
  onToggle,
  onEdit,
  onDelete,
}: {
  task: ScheduledTaskView;
  onRunNow: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("scheduledTasks");
  const locale = useLocale();
  const active = task.status === "active";
  return (
    <li className="flex items-start justify-between gap-3 rounded-card border border-border bg-card p-5">
      <div className="flex min-w-0 flex-col gap-3">
        <h2 className="truncate font-semibold">{task.name}</h2>
        <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span
            className={cn(
              "rounded-md px-2 py-0.5 text-xs font-medium",
              active ? "bg-success/10 text-success" : "bg-muted text-muted-foreground",
            )}
          >
            {t(`status.${task.status}`)}
          </span>
          <span>
            {describeCron(task.cronExpression, locale)} ({task.timezone})
          </span>
        </p>
      </div>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t("options", { name: task.name })}>
            <MoreVertical size={18} aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="end" className="min-w-40">
          <MenuItem onSelect={onRunNow} disabled={!active}>
            <Play size={16} aria-hidden />
            {t("actions.runNow")}
          </MenuItem>
          <MenuItem onSelect={onToggle}>
            {active ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
            {t(active ? "actions.pause" : "actions.resume")}
          </MenuItem>
          <MenuItem onSelect={onEdit}>
            <Pencil size={16} aria-hidden />
            {t("actions.edit")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={onDelete} className="text-destructive">
            <Trash2 size={16} aria-hidden />
            {t("actions.delete")}
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}

/** Estado vacío: las tareas se crean conversando con el agente. */
function EmptyTasks() {
  const t = useTranslations("scheduledTasks.empty");
  return (
    <div className="flex flex-col items-center gap-2 rounded-card bg-card px-6 py-12 text-center">
      <CalendarClock size={28} aria-hidden className="text-muted-foreground" />
      <p className="font-semibold">{t("title")}</p>
      <p className="text-sm text-muted-foreground">{t("body")}</p>
    </div>
  );
}

/**
 * Ideas de tareas: al elegir una se pide al agente que la configure.
 * @param props Plantilla en curso y envío al chat.
 */
function TaskIdeas({
  startedFrom,
  onStart,
}: {
  startedFrom: StartedFrom | null;
  onStart: (id: ScheduledTaskTemplateId) => void;
}) {
  const t = useTranslations("scheduledTasks");
  return (
    <section aria-labelledby="task-ideas" className="flex flex-col gap-3">
      <h2 id="task-ideas" className="text-sm font-semibold">
        {t("ideasTitle")}
      </h2>
      <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {SCHEDULED_TASK_TEMPLATE_IDS.map((id) => {
          const Icon = TEMPLATE_ICONS[id];
          const started = startedFrom === id;
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => onStart(id)}
                disabled={startedFrom !== null}
                className={cn(
                  "flex h-full w-full cursor-pointer items-start gap-3 rounded-card p-2 text-left transition-colors hover:bg-card disabled:cursor-default",
                  started && "bg-card",
                )}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card">
                  <Icon size={16} aria-hidden />
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm font-semibold">{t(`templates.${id}.title`)}</span>
                  <span className="text-sm text-muted-foreground">{t(`templates.${id}.description`)}</span>
                  {started ? (
                    <StartedInChat />
                  ) : (
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Clock size={12} aria-hidden />
                      {t(`templates.${id}.schedule`)}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Tareas programadas de la marca e ideas para crear nuevas desde el chat. */
export function ScheduledTasksView() {
  const t = useTranslations("scheduledTasks");
  const tCommon = useTranslations("common");
  const errorMessage = useErrorMessage();
  const { brand } = useWorkspace();
  const { list, setStatus, runNow, remove } = useScheduledTasks(brand.id);
  const { startedFrom, start } = useStartInChat();
  const [deleting, setDeleting] = useState<ScheduledTaskView | null>(null);

  const act = (promise: Promise<unknown>, success: string) =>
    promise.then(() => toast.success(success)).catch((error: unknown) => toast.error(errorMessage(error)));

  const confirmDelete = () => {
    if (!deleting) return;
    void act(remove.mutateAsync(deleting.id), t("deleted")).finally(() => setDeleting(null));
  };

  return (
    <div className="flex w-full flex-col gap-6 p-4 sm:p-6">
      <header className="flex items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold">{t("title")}</h1>
        {startedFrom === "new" ? (
          <StartedInChat />
        ) : (
          <Button variant="outline" size="sm" onClick={() => start("new", t("newTaskRequest"))} disabled={startedFrom !== null}>
            {t("newTask")}
          </Button>
        )}
      </header>
      {list.isPending ? (
        <div className="flex justify-center py-12 text-muted-foreground" role="status" aria-label={tCommon("loading")}>
          <Loader2 size={20} aria-hidden className="animate-spin" />
        </div>
      ) : list.isError ? (
        <div className="flex flex-col items-center gap-3 rounded-card bg-card py-10 text-center" role="alert">
          <p className="text-muted-foreground">{t("loadError")}</p>
          <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
            {tCommon("retry")}
          </Button>
        </div>
      ) : list.data.length === 0 ? (
        <EmptyTasks />
      ) : (
        <ul className="flex flex-col gap-3" aria-label={t("title")}>
          {list.data.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              onRunNow={() => void act(runNow.mutateAsync(task.id), t("runQueued"))}
              onToggle={() =>
                void act(setStatus.mutateAsync(task), t(task.status === "active" ? "paused" : "resumed"))
              }
              onEdit={() => start("new", t("editRequest", { name: task.name }))}
              onDelete={() => setDeleting(task)}
            />
          ))}
        </ul>
      )}
      <TaskIdeas startedFrom={startedFrom} onStart={(id) => start(id, t(`templates.${id}.prompt`))} />
      <DeleteTaskDialog
        task={deleting}
        pending={remove.isPending}
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
