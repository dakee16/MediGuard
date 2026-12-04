"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Network } from "lucide-react";
import { cn } from "../../lib/utils";

// Only Nexus is shown. Scan, Meds, Schedule and Pharmacy pages still exist; add them here to show them.
const TABS = [{ href: "/nexus", label: "Nexus", icon: Network }];

// Top tab bar, centered, on every screen size.
export function AppNav() {
  const pathname = usePathname();

  return (
    <nav className="sticky top-0 z-40 bg-ink-50">
      <div className="mx-auto max-w-5xl px-2 flex items-center justify-start sm:justify-center gap-1 overflow-x-auto no-scrollbar">
        {TABS.map(({ href, label, icon: Icon }) => {
          const active = pathname?.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors",
                active
                  ? "border-teal-600 text-ink-950"
                  : "border-transparent text-ink-500 hover:text-ink-900"
              )}
            >
              <Icon className="w-4 h-4" strokeWidth={2} />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
