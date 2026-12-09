"use client";
import dynamic from "next/dynamic";

const LatticeScene = dynamic(() => import("@/components/lattice-scene"), { ssr: false });

export function LatticeFigure() {
  return (
    <figure className="relative -mx-5 sm:mx-0">
      <div className="relative aspect-square w-full lg:aspect-auto lg:h-full lg:min-h-[520px]">
        <LatticeScene className="absolute inset-0" />
      </div>
      <figcaption className="mx-5 mt-2 border-t border-line pt-3 text-xs text-paper-dim sm:mx-0 lg:absolute lg:inset-x-0 lg:bottom-0">
        Fig. 1. A lattice drawn from a skewed basis. The amber point lies just off the lattice; finding the nearest lattice point
        (the amber segment) is easy here in 3 dimensions. ML-DSA rests on problems of this kind in 1,024 dimensions, where no
        quick method, classical or quantum, is known.
      </figcaption>
    </figure>
  );
}
