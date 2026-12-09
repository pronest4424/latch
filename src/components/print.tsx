import Image from "next/image";

/** Cyanotype prints made for Latch with Google Flow (Nano Banana Pro), cropped to the print. */
export const PRINTS = {
  latch: { alt: "Cyanotype print of an iron door latch", w: 519, h: 347 },
  account: { alt: "Cyanotype print of a small strongbox", w: 519, h: 347 },
  hybrid: { alt: "Cyanotype print of two crossed keys", w: 519, h: 347 },
  controller: { alt: "Cyanotype print of an hourglass beside a padlock", w: 519, h: 347 },
  inspector: { alt: "Cyanotype print of a magnifying glass over a twig", w: 519, h: 347 },
  readiness: { alt: "Cyanotype print of a chain with one crystal link", w: 519, h: 347 },
  key: { alt: "Cyanotype print of a skeleton key", w: 519, h: 347 },
  seal: { alt: "Cyanotype print of a wax seal and a quill", w: 519, h: 347 },
  agent: { alt: "Cyanotype print of a mechanical hand holding a key", w: 519, h: 347 },
} as const;

export type PrintName = keyof typeof PRINTS;

export function Print({ name, width = 120, className, decorative = true }: { name: PrintName; width?: number; className?: string; decorative?: boolean }) {
  const p = PRINTS[name];
  return (
    <Image
      src={`/prints/${name}.webp`}
      alt={decorative ? "" : p.alt}
      width={width}
      height={Math.round((width * p.h) / p.w)}
      className={`border border-line-strong object-cover ${className ?? ""}`}
    />
  );
}
