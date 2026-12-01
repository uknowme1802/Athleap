"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import RequireSignIn from "@/components/RequireSignIn";

const LINKS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/courier", label: "Courier" },
  { href: "/admin/returns", label: "Returns" },
  { href: "/admin/disputes", label: "Disputes" },
  { href: "/admin/coupons", label: "Coupons" },
  { href: "/admin/banners", label: "Banners" },
  { href: "/admin/media", label: "Pictures" },
  { href: "/admin/fraud", label: "Fraud" },
  { href: "/admin/sellers", label: "Sellers" },
  { href: "/admin/payouts", label: "Payouts" },
  { href: "/admin/invoices", label: "Invoices" },
  { href: "/admin/messages", label: "Messages" },
  { href: "/admin/listings", label: "Listings" },
  { href: "/admin/brand-requests", label: "Brand requests" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireSignIn message="Sign in with an Athleap staff number to open the admin panel.">
      <AdminOnly>{children}</AdminOnly>
    </RequireSignIn>
  );
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const path = usePathname();
  if (user?.role !== "ADMIN") {
    return (
      <div className="container section empty">
        <h1>Staff only</h1>
        <p className="muted">This account does not have access to the admin panel.</p>
        <Link href="/" className="btn btn-primary">Back to the shop</Link>
      </div>
    );
  }
  return (
    <div className="container section">
      <span className="eyebrow">Admin</span>
      <h1 style={{ marginTop: 4 }}>Athleap admin panel</h1>
      <nav className="tabs" aria-label="Admin sections">
        {LINKS.map((l) => {
          const on = l.href === "/admin" ? path === "/admin" : path.startsWith(l.href);
          return (
            <Link key={l.href} href={l.href} className={"tab" + (on ? " on" : "")}>{l.label}</Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
