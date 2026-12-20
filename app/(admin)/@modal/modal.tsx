"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** A sheet over the current page: Esc or a click outside goes back, which closes it. Full screen on phones. */
export function Modal({ label, children }: { label: string; children: React.ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") router.back(); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", onKey); };
  }, [router]);
  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/30 backdrop-blur-[2px] sm:items-center sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) router.back(); }}>
      <div role="dialog" aria-modal="true" aria-label={label}
        className="flex h-dvh w-full max-w-5xl flex-col overflow-hidden bg-surface shadow-2xl sm:h-[min(56rem,calc(100dvh-3rem))] sm:rounded-[18px]">
        {children}
      </div>
    </div>
  );
}
