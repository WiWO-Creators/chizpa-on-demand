"use client";
import { isSchedulable } from "@chizpa/shared";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
  addDays,
  type DayKey,
  dayKeyInZone,
  startOfWeek,
  type TimeOfDay,
  timeInZone,
  weekDays,
  zonedIso,
} from "@/lib/social-calendar";

/** Hora propuesta cuando el post no tiene una fecha futura: la próxima hora en punto. */
const NEXT_HOUR_MS = 3_600_000;

/**
 * Fecha inicial del formulario: la del post si sigue siendo futura.
 * @param scheduledAt Fecha actual del post.
 */
function initialInstant(scheduledAt: string | null): string {
  if (scheduledAt && isSchedulable(scheduledAt)) return scheduledAt;
  const next = new Date(Date.now() + NEXT_HOUR_MS);
  next.setUTCMinutes(0, 0, 0);
  return next.toISOString();
}

/**
 * Rueda de un valor (hora, minuto o AM/PM) con flechas arriba y abajo.
 * @param props Etiqueta, valores visibles y acciones.
 */
function Spinner({
  label,
  value,
  previous,
  next,
  onUp,
  onDown,
}: {
  label: string;
  value: string;
  previous?: string;
  next?: string;
  onUp: () => void;
  onDown: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col items-center gap-1 text-sm"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${label} +`}
        onClick={onUp}
      >
        <ChevronUp size={14} aria-hidden />
      </Button>
      <span aria-hidden className="h-5 text-muted-foreground">
        {previous}
      </span>
      <output
        aria-label={label}
        className="w-12 rounded-pill bg-card py-1 text-center font-semibold shadow-sm"
      >
        {value}
      </output>
      <span aria-hidden className="h-5 text-muted-foreground">
        {next}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${label} −`}
        onClick={onDown}
      >
        <ChevronDown size={14} aria-hidden />
      </Button>
    </div>
  );
}

const wrap = (value: number, min: number, max: number) =>
  value > max ? min : value < min ? max : value;
const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Selector de hora de 12 horas en la zona de la marca.
 * @param props Hora y cambio.
 */
function TimePicker({
  time,
  onChange,
}: {
  time: TimeOfDay;
  onChange: (time: TimeOfDay) => void;
}) {
  const t = useTranslations("socials.reschedule");
  const togglePeriod = () =>
    onChange({ ...time, period: time.period === "AM" ? "PM" : "AM" });
  return (
    <div className="flex justify-around rounded-card bg-muted p-3">
      <Spinner
        label={t("hour")}
        value={String(time.hour)}
        previous={String(wrap(time.hour - 1, 1, 12))}
        next={String(wrap(time.hour + 1, 1, 12))}
        onUp={() => onChange({ ...time, hour: wrap(time.hour - 1, 1, 12) })}
        onDown={() => onChange({ ...time, hour: wrap(time.hour + 1, 1, 12) })}
      />
      <Spinner
        label={t("minute")}
        value={pad(time.minute)}
        previous={pad(wrap(time.minute - 1, 0, 59))}
        next={pad(wrap(time.minute + 1, 0, 59))}
        onUp={() => onChange({ ...time, minute: wrap(time.minute - 1, 0, 59) })}
        onDown={() =>
          onChange({ ...time, minute: wrap(time.minute + 1, 0, 59) })
        }
      />
      <Spinner
        label={t("period")}
        value={time.period}
        onUp={togglePeriod}
        onDown={togglePeriod}
      />
    </div>
  );
}

/**
 * Elegir día de la semana y hora para reprogramar un post.
 * @param props Fecha actual, zona, hoy, estado de envío y confirmación (ISO UTC).
 */
export function RescheduleForm({
  scheduledAt,
  timeZone,
  today,
  pending,
  onConfirm,
}: {
  scheduledAt: string | null;
  timeZone: string;
  today: DayKey;
  pending: boolean;
  onConfirm: (iso: string) => void;
}) {
  const t = useTranslations("socials.reschedule");
  const locale = useLocale();
  const [start] = useState(() => initialInstant(scheduledAt));
  const [day, setDay] = useState<DayKey>(() => dayKeyInZone(start, timeZone));
  const [week, setWeek] = useState<DayKey>(() => startOfWeek(day));
  const [time, setTime] = useState<TimeOfDay>(() =>
    timeInZone(start, timeZone),
  );
  const [invalid, setInvalid] = useState(false);
  const days = weekDays(week);
  const utc = (key: DayKey) => new Date(`${key}T12:00:00Z`);
  const monthLabel = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(utc(week));
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
  const zoneLabel = timeZone.split("/").pop()?.replaceAll("_", " ") ?? timeZone;

  function confirm() {
    const iso = zonedIso(day, time, timeZone);
    if (!isSchedulable(iso)) return setInvalid(true);
    setInvalid(false);
    onConfirm(iso);
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t("day")}</h3>
        <div className="rounded-card bg-muted p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm first-letter:uppercase">{monthLabel}</span>
            <span className="flex">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("previousWeek")}
                disabled={week <= startOfWeek(today)}
                onClick={() => setWeek(addDays(week, -7))}
              >
                <ChevronLeft size={14} aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("nextWeek")}
                onClick={() => setWeek(addDays(week, 7))}
              >
                <ChevronRight size={14} aria-hidden />
              </Button>
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {days.map((key) => (
              <button
                key={key}
                type="button"
                disabled={key < today}
                aria-pressed={key === day}
                onClick={() => setDay(key)}
                className={cn(
                  "flex cursor-pointer flex-col items-center rounded-lg border border-transparent bg-card py-1 text-xs transition-colors hover:border-border disabled:cursor-not-allowed disabled:opacity-40",
                  key === day && "border-success text-success",
                )}
              >
                <span className="capitalize">{weekday.format(utc(key))}</span>
                <span className="font-semibold">{Number(key.slice(8))}</span>
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t("time")}</h3>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Clock size={14} aria-hidden />
          {t("timeLabel", {
            hour: time.hour,
            minute: pad(time.minute),
            period: time.period,
            zone: zoneLabel,
          })}
        </p>
        <TimePicker time={time} onChange={setTime} />
      </section>
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t("inPast")}
        </p>
      ) : null}
      <Button
        variant="gradient"
        className="mt-auto w-full"
        disabled={pending}
        onClick={confirm}
      >
        {t("confirm")}
      </Button>
    </div>
  );
}
