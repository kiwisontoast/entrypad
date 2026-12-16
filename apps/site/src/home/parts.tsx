import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

/** The landing page's building blocks, shared by the page and the pack galleries it loads as they come near. */

/** The width of an element's box, kept current as the page resizes. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(280, Math.floor(el.clientWidth))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export function Island({ children, className }: { children: (width: number) => ReactNode; className?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  return (
    <div ref={ref} className={className}>
      {children(width)}
    </div>
  );
}

/** One card of a gallery: a title, a line on what it shows, the figure live in place, and a link to open it in the editor. */
export function GalleryCard({ title, note, wide, href, children }: { title: string; note: string; wide?: boolean; href: string; children: (width: number) => ReactNode }) {
  return (
    <article className={wide ? "card wide" : "card"}>
      <h3>{title}</h3>
      <p>{note}</p>
      <Island className="card-figure">{children}</Island>
      <a className="open" href={href}>
        Open in the editor
      </a>
    </article>
  );
}
