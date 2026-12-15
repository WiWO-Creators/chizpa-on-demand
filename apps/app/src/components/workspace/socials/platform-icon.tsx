import type { SocialPlatform } from "@chizpa/shared";
import {
  AtSign,
  Facebook,
  Instagram,
  Cloud,
  Linkedin,
  MapPin,
  Music2,
  Pin,
  Share2,
  Twitter,
  Youtube,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";

/** Ícono y color de marca de las redes conocidas. */
const PLATFORM_STYLE: Record<
  SocialPlatform,
  { icon: LucideIcon; className: string }
> = {
  instagram: {
    icon: Instagram,
    className: "bg-[linear-gradient(45deg,#f9a825,#e91e63,#8e24aa)] text-white",
  },
  facebook: { icon: Facebook, className: "bg-[#1877f2] text-white" },
  tiktok: { icon: Music2, className: "bg-ink text-white" },
  linkedin: { icon: Linkedin, className: "bg-[#0a66c2] text-white" },
  x: { icon: Twitter, className: "bg-ink text-white" },
  youtube: { icon: Youtube, className: "bg-[#ff0000] text-white" },
  threads: { icon: AtSign, className: "bg-ink text-white" },
  pinterest: { icon: Pin, className: "bg-[#e60023] text-white" },
  bluesky: { icon: Cloud, className: "bg-[#0085ff] text-white" },
  googlebusiness: { icon: MapPin, className: "bg-[#4285f4] text-white" },
};

/** Ícono genérico de las redes sin entrada propia. */
const FALLBACK_STYLE = { icon: Share2, className: "bg-ink text-white" };

/**
 * Insignia redonda de una red social.
 * @param props Red y tamaño en píxeles.
 */
export function PlatformIcon({
  platform,
  size = 28,
  className,
}: {
  platform: SocialPlatform;
  size?: number;
  className?: string;
}) {
  const { icon: Icon, className: tone } =
    PLATFORM_STYLE[platform] ?? FALLBACK_STYLE;
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full",
        tone,
        className,
      )}
    >
      <Icon size={Math.round(size * 0.55)} />
    </span>
  );
}
