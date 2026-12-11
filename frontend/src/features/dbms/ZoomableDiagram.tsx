"use client";
import { MagnifyingGlassMinus, MagnifyingGlassPlus, ArrowsIn } from "@phosphor-icons/react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";

/**
 * The ER diagram, zoomable and scrollable. It is a 3,200 px wide image, so it starts at 200 % (readable) and "Fit"
 * shows the whole. `grayscale` mutes mermaid's default entity colours, which are outside the Bone and Ink palette.
 */
export function ZoomableDiagram({ src, alt }: { src: string; alt: string }) {
  const [zoom, setZoom] = useState(2);
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <Button size="sm" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(1, z - 0.5))} icon={<MagnifyingGlassMinus size={16} aria-hidden />} />
        <Button size="sm" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, z + 0.5))} icon={<MagnifyingGlassPlus size={16} aria-hidden />} />
        <Button size="sm" variant="ghost" onClick={() => setZoom(1)} icon={<ArrowsIn size={16} aria-hidden />}>Fit</Button>
        <span className="font-mono text-caption text-ink-3" aria-live="polite">{Math.round(zoom * 100)}%</span>
      </div>
      <div className="max-h-[70vh] overflow-auto rounded-lg bg-raised shadow-hair" tabIndex={0} aria-label="ER diagram, scrollable">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} style={{ width: `${zoom * 100}%`, maxWidth: "none" }} className="block h-auto grayscale dark:invert" />
      </div>
    </div>
  );
}
