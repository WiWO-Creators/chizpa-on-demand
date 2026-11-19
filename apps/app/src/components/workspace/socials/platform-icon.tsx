import type { SocialPlatform } from "@chizpa/shared";
import {
  AtSign,
  Facebook,
  Instagram,
  Linkedin,
  Music2,
  Pin,
  Twitter,
  Youtube,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";

/** Ícono y color de marca de cada red. */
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
};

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
  const { icon: Icon, className: tone } = PLATFORM_STYLE[platform];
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
