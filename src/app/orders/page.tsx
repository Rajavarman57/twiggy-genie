"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface OrderSummary {
  id: string;
  restaurantId: string;
  status: string;
  total: number;
  address: string;
  etaMinutes: number;
  placedAt: string;
  cancelledAt: string | null;
}

const STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

function statusBadgeClass(status: string): string {
  if (status === "DELIVERED") return "badge badge-success";
  if (status === "CANCELLED") return "badge badge-danger";
  if (status === "OUT_FOR_DELIVERY") return "badge badge-warn";
  return "badge badge-accent";
}

function canCancel(status: string): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}

function OrderCard({
  order,
  onStatusUpdate,
  onCancel,
  cancellingId,
}: {
  order: OrderSummary;
  onStatusUpdate: (id: string, status: string) => void;
  onCancel: (id: string) => void;
  cancellingId: string | null;
}) {
  useEffect(() => {
    if (order.status === "DELIVERED" || order.status === "CANCELLED") return;
    let active = true;
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const connect = () => {
      if (!active || attempts >= 8) return;
      attempts += 1;
      es = new EventSource(`/api/orders/${order.id}/stream`);
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data) as { status?: string };
          if (data.status && data.status !== order.status) {
            onStatusUpdate(order.id, data.status);
          }
          if (data.status === "DELIVERED" || data.status === "CANCELLED") {
            active = false;
            es?.close();
          }
        } catch {
          // Ignore malformed SSE message
        }
      };
      es.onerror = () => {
        es?.close();
        if (active) {
          timer = setTimeout(connect, 1500);
        }
      };
    };

    connect();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      es?.close();
    };
  }, [order.id, order.status, onStatusUpdate]);

  const stepIndex = STEPS.indexOf(order.status as (typeof STEPS)[number]);

  return (
    <div className="card stack">
      <div className="row" style={{ flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: "1rem" }}>Order #{order.id.slice(0, 8)}</strong>
          <div className="muted">
            Restaurant {order.restaurantId} • {new Date(order.placedAt).toLocaleString()}
          </div>
        </div>
        <span className={statusBadgeClass(order.status)}>
          {order.status.replaceAll("_", " ")}
        </span>
      </div>

      {order.status !== "CANCELLED" && (
        <div className="chip-group" aria-label="Order progress">
          {STEPS.map((s, idx) => (
            <span
              key={s}
              className={`badge ${idx <= stepIndex ? "badge-success" : ""}`}
            >
              {s.replaceAll("_", " ")}
            </span>
          ))}
        </div>
      )}

      <div className="row" style={{ flexWrap: "wrap" }}>
        <div className="muted">
          Total: <strong style={{ color: "var(--text)" }}>₹{order.total}</strong> • ETA{" "}
          {order.etaMinutes} min • {order.address}
        </div>
        {canCancel(order.status) && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={cancellingId === order.id}
            onClick={() => onCancel(order.id)}
          >
            {cancellingId === order.id ? "Cancelling..." : "Cancel order"}
          </button>
        )}
      </div>
    </div>
  );
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [unauth, setUnauth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  async function loadOrders() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/orders", { credentials: "include" });
      if (res.status === 401) {
        setUnauth(true);
        return;
      }
      const data = (await res.json()) as {
        orders?: OrderSummary[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Failed to load orders.");
        return;
      }
      setOrders(data.orders ?? []);
    } catch {
      setError("Network error while loading orders.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOrders();
  }, []);

  const handleStatusUpdate = (id: string, status: string) => {
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status } : o)));
  };

  async function handleCancel(id: string) {
    setCancellingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${id}/cancel`, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json()) as {
        order?: OrderSummary;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Could not cancel order.");
        return;
      }
      if (data.order) {
        handleStatusUpdate(id, data.order.status);
      }
    } catch {
      setError("Network error while cancelling order.");
    } finally {
      setCancellingId(null);
    }
  }

  if (unauth) {
    return (
      <main className="container">
        <div className="card" style={{ maxWidth: 480, margin: "2rem auto" }}>
          <h1 style={{ marginTop: 0 }}>Please log in</h1>
          <p className="muted">Sign in to view and track your orders.</p>
          <Link href="/login" className="btn btn-primary">
            Go to Login
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="container" style={{ maxWidth: 860 }}>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <h1 style={{ margin: 0 }}>Orders</h1>
        <Link href="/chat" className="btn btn-primary btn-sm">
          New order in Chat
        </Link>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <div className="card muted">Loading orders...</div>
      ) : orders.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>
            You haven&apos;t placed any orders yet.
          </p>
          <Link href="/chat" className="btn btn-primary btn-sm">
            Ask Genie for dinner
          </Link>
        </div>
      ) : (
        <div className="stack">
          {orders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onStatusUpdate={handleStatusUpdate}
              onCancel={handleCancel}
              cancellingId={cancellingId}
            />
          ))}
        </div>
      )}
    </main>
  );
}
