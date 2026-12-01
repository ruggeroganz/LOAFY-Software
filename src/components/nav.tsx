"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Stock" },
  { href: "/orders", label: "Orders" },
  { href: "/incoming", label: "Incoming" },
  { href: "/reconcile", label: "Reconcile" },
  { href: "/settings", label: "Settings" },
];

export function Nav() {
  const pathname = usePathname();
  if (pathname === "/login") return null;
  const isCurrent = (href: string) => (href === "/" ? pathname === "/" || pathname.startsWith("/products") : pathname.startsWith(href));

  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-8 px-4">
          <Link href="/" className="text-base font-semibold tracking-tight text-brand">
            LOAFY Ops
          </Link>
          <nav className="hidden gap-1 sm:flex">
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isCurrent(link.href) ? "page" : undefined}
                className="rounded-lg px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100 aria-[current]:bg-stone-100 aria-[current]:font-medium aria-[current]:text-ink"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <Link href="/move" className="btn btn-primary btn-small ml-auto">
            Record stock change
          </Link>
        </div>
      </header>
      <nav className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] sm:hidden">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            aria-current={isCurrent(link.href) ? "page" : undefined}
            className="flex h-14 items-center justify-center text-xs text-stone-500 aria-[current]:font-semibold aria-[current]:text-brand"
          >
            {link.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
