import Image from "next/image";
import { BRAND } from "@/lib/brand";
import mark from "../../public/brand/latch-mark.png";

/** The mark: a latch whose bolt is a small lattice. Generated with Google Flow, white on transparent. */
export function LatchMark({ size = 28, className }: { size?: number; className?: string }) {
  const h = Math.round(size * 0.82);
  const w = Math.round((h * mark.width) / mark.height);
  return <Image src={mark} alt="" width={w} height={h} className={className} priority />;
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ""}`}>
      <LatchMark size={36} />
      <span className="display text-[1.35rem] lowercase tracking-tight">{BRAND.name}</span>
    </span>
  );
}
