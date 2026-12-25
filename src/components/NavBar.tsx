"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { MessageSquare, Package, User, UtensilsCrossed } from "lucide-react";

export function NavBar() {
  const pathname = usePathname();
  const router = useRouter();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => {
        if (active) setSignedIn(res.ok);
      })
      .catch(() => {
        if (active) setSignedIn(false);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  async function handleLogout() {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    });
    setSignedIn(false);
    router.push("/login");
  }

  return (
    <header className="navbar">
      <Link href="/" className="brand">
        <UtensilsCrossed size={20} />
        <span>Twiggy Genie</span>
      </Link>
      <nav className="nav-links" aria-label="Main navigation">
        {signedIn ? (
          <>
            <Link
              href="/chat"
              className={`nav-link ${pathname === "/chat" ? "active" : ""}`}
            >
              <MessageSquare size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              Genie Chat
            </Link>
            <Link
              href="/orders"
              className={`nav-link ${pathname === "/orders" ? "active" : ""}`}
            >
              <Package size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              Orders
            </Link>
            <Link
              href="/profile"
              className={`nav-link ${pathname === "/profile" ? "active" : ""}`}
            >
              <User size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              Profile
            </Link>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
              Log out
            </button>
          </>
        ) : (
          <>
            <Link
              href="/login"
              className={`nav-link ${pathname === "/login" ? "active" : ""}`}
            >
              Log in
            </Link>
            <Link href="/signup" className="btn btn-primary btn-sm">
              Sign up
            </Link>
          </>
        )}
      </nav>
    </header>
  );
}
