"use client";
import { UGC_ACTORS, type UgcActorId } from "@chizpa/shared";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";

const AVATAR_TONES = [
  "from-pink-100 to-lavender",
  "from-amber-50 to-pink-100",
  "from-sky-50 to-lavender",
] as const;

/**
 * Actor del catálogo AI UGC que habla a cámara.
 * @param props Actor elegido y receptor.
 */
export function ActorStep({
  actorId,
  onActor,
}: {
  actorId: UgcActorId;
  onActor: (id: UgcActorId) => void;
}) {
  const t = useTranslations("createContent.actors");
  return (
    <fieldset>
      <legend className="mb-3 text-sm font-medium">{t("label")}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {UGC_ACTORS.map((actor, index) => {
          const name = t(`${actor.id}.name`);
          return (
            <button
              key={actor.id}
              type="button"
              aria-pressed={actorId === actor.id}
              onClick={() => onActor(actor.id)}
              className={cn(
                "flex cursor-pointer flex-col gap-3 rounded-card border border-border p-3 text-left transition-colors hover:bg-muted",
                actorId === actor.id &&
                  "border-primary bg-lavender hover:bg-lavender",
              )}
            >
              <span
                className={cn(
                  "grid aspect-square w-full place-items-center rounded-xl bg-gradient-to-br font-display text-3xl font-bold text-purple-deep",
                  AVATAR_TONES[index % AVATAR_TONES.length],
                )}
                aria-hidden
              >
                {name.charAt(0)}
              </span>
              <span className="text-sm font-medium">{name}</span>
              <span className="text-xs text-muted-foreground">
                {t(`${actor.id}.body`)}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
