import Link from "next/link";

export default function HomePage() {
  return (
    <main className="container">
      <div className="card" style={{ maxWidth: 680, margin: "2.5rem auto", padding: "2rem" }}>
        <span className="badge badge-accent">MCP-powered • Policy-enforced</span>
        <h1 style={{ fontSize: "2rem", margin: "0.75rem 0 0.5rem" }}>
          Order food with Twiggy Genie
        </h1>
        <p className="muted" style={{ fontSize: "1rem", marginBottom: "1.5rem" }}>
          Ask in English or Hinglish. Your diet, allergens, city hours, and budget limits are
          enforced in code on every tool call — and no order is placed without your explicit
          confirmation.
        </p>
        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          <Link href="/chat" className="btn btn-primary">
            Open Genie Chat
          </Link>
          <Link href="/signup" className="btn btn-secondary">
            Create account
          </Link>
          <Link href="/login" className="btn btn-secondary">
            Log in
          </Link>
        </div>
      </div>
    </main>
  );
}
