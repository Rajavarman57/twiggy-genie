"use client";

import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send, ShoppingCart, Sparkles, Volume2, VolumeX } from "lucide-react";

interface ToolTraceEntry {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTraceEntry[] | null;
}

interface PreviewCardData {
  confirmation_id: string;
  expires_at: string;
  items: Array<{
    dish_id: string;
    name: string;
    price: number;
    quantity: number;
    line_total: number;
  }>;
  total: number;
  eta_minutes: number;
  address: string;
  warnings: Array<"HIGH_VALUE" | "OVER_BUDGET">;
}

interface PendingConfirmation {
  chatId: string;
  confirmationId: string;
  stage: "CONFIRM" | "ACK_WARNINGS";
  preview: PreviewCardData;
  expiresAt: string;
}

interface CartState {
  restaurant: { id: string; name: string; city: string } | null;
  items: Array<{
    dishId: string;
    name: string;
    price: number;
    quantity: number;
    lineTotal: number;
  }>;
  total: number;
  etaMinutes: number;
  warnings: Array<"HIGH_VALUE" | "OVER_BUDGET">;
  maxTotal?: number | null;
}

interface UsualDish {
  dishId: string;
  name: string;
  price: number;
  restaurantName: string;
  etaMinutes: number;
  orderCount: number;
}

export default function ChatPage() {
  const [unauth, setUnauth] = useState(false);
  const [chatId, setChatId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [liveTools, setLiveTools] = useState<ToolTraceEntry[]>([]);
  const [liveText, setLiveText] = useState("");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  const [cart, setCart] = useState<CartState | null>(null);
  const [usual, setUsual] = useState<UsualDish[]>([]);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<{ start: () => void; stop: () => void } | null>(null);
  const orderStreamRef = useRef<{ es: EventSource | null; timer: ReturnType<typeof setTimeout> | null }>({
    es: null,
    timer: null,
  });

  const stopOrderStream = useCallback(() => {
    if (orderStreamRef.current.timer) {
      clearTimeout(orderStreamRef.current.timer);
      orderStreamRef.current.timer = null;
    }
    if (orderStreamRef.current.es) {
      orderStreamRef.current.es.close();
      orderStreamRef.current.es = null;
    }
  }, []);

  const watchOrderInChat = useCallback(
    (orderId: string, initialStatus: string) => {
      stopOrderStream();
      let lastStatus = initialStatus;
      let attempts = 0;

      const connect = () => {
        if (attempts >= 8) return;
        attempts += 1;
        const es = new EventSource(`/api/orders/${orderId}/stream`);
        orderStreamRef.current.es = es;

        es.onmessage = (ev) => {
          try {
            const data = JSON.parse(ev.data) as { status?: string; etaMinutes?: number };
            if (!data.status) return;
            if (data.status !== lastStatus) {
              lastStatus = data.status;
              const label = data.status.replaceAll("_", " ");
              setMessages((prev) => [
                ...prev,
                {
                  id: `status-${orderId}-${data.status}-${Date.now()}`,
                  role: "assistant",
                  content: `Order update (#${orderId.slice(0, 8)}): ${label}${
                    data.etaMinutes ? ` • ETA ${data.etaMinutes} min` : ""
                  }.`,
                },
              ]);
            }
            if (data.status === "DELIVERED" || data.status === "CANCELLED") {
              stopOrderStream();
            }
          } catch {
            // Ignore malformed SSE message
          }
        };

        es.onerror = () => {
          es.close();
          if (orderStreamRef.current.es === es) {
            orderStreamRef.current.es = null;
          }
          if (lastStatus !== "DELIVERED" && lastStatus !== "CANCELLED") {
            orderStreamRef.current.timer = setTimeout(connect, 1500);
          }
        };
      };

      connect();
    },
    [stopOrderStream],
  );

  useEffect(() => {
    return () => {
      stopOrderStream();
    };
  }, [stopOrderStream]);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        maxAlternatives: number;
        onresult:
          | ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void)
          | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort?: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        maxAlternatives: number;
        onresult:
          | ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void)
          | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort?: () => void;
      };
    };
    const Recognition = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (Recognition) {
      setVoiceSupported(true);
      const rec = new Recognition();
      // Keep en-IN so Hinglish is transcribed in Roman script (parser does not read Devanagari).
      rec.lang = "en-IN";
      rec.continuous = false;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const parts: string[] = [];
        for (let i = 0; i < ev.results.length; i++) {
          const piece = ev.results[i]?.[0]?.transcript?.trim();
          if (piece) parts.push(piece);
        }
        const transcript = parts.join(" ").trim();
        // Always populate the text input so a spoken "yes" shows the transcript
        // and still requires the user to click Confirm (never auto-places).
        if (transcript) {
          setError(null);
          setInput(transcript);
        } else {
          setError("No speech detected. Please speak clearly and try again.");
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        const code = ev?.error ?? "";
        if (code === "not-allowed" || code === "service-not-allowed") {
          setError(
            "Microphone permission denied. Please allow mic access in your browser settings and try again.",
          );
        } else if (code === "no-speech") {
          setError("No speech detected. Please try speaking again.");
        } else if (code === "network") {
          setError(
            "Voice recognition network error. Check your internet connection or type your message instead.",
          );
        } else if (code === "audio-capture") {
          setError(
            "No microphone found. Please connect a microphone or type your message.",
          );
        } else if (code && code !== "aborted") {
          setError(`Voice input error (${code}). Please type your message instead.`);
        }
      };
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
    } else {
      setVoiceSupported(false);
    }
    if (typeof window.speechSynthesis !== "undefined") {
      setTtsSupported(true);
    }
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup stop errors
      }
    };
  }, []);

  function toggleVoiceInput() {
    if (!voiceSupported || !recognitionRef.current) {
      setError(
        "Voice input is not supported in this browser. Please use Chrome or Edge, or type your message.",
      );
      return;
    }
    const rec = recognitionRef.current;
    if (listening) {
      try {
        rec.stop();
      } catch {
        // Ignore stop error
      }
      setListening(false);
    } else {
      setError(null);
      setListening(true);
      try {
        rec.start();
      } catch {
        setListening(false);
        setError("Could not start voice input. Please try again or type your message.");
      }
    }
  }

  const loadCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { credentials: "include" });
      if (res.status === 401) {
        setUnauth(true);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { cart?: CartState };
        if (data.cart) setCart(data.cart);
      }
    } catch {
      // Ignore transient cart fetch failure
    }
  }, []);

  const loadUsual = useCallback(async () => {
    try {
      const res = await fetch("/api/genie/usual", { credentials: "include" });
      if (res.ok) {
        const data = (await res.json()) as { usual?: UsualDish[] };
        setUsual(data.usual ?? []);
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    void loadCart();
    void loadUsual();
  }, [loadCart, loadUsual]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveTools, liveText, pending]);

  async function consumeSse(res: Response) {
    if (!res.body) throw new Error("Empty response stream.");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const collectedTools: ToolTraceEntry[] = [];
    let streamedText = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";

      for (const chunk of chunks) {
        const line = chunk
          .split("\n")
          .find((l) => l.startsWith("data: "));
        if (!line) continue;
        const json = line.slice(6);
        const event = JSON.parse(json) as {
          type: string;
          chatId?: string;
          delta?: string;
          entry?: ToolTraceEntry;
          pending?: PendingConfirmation | null;
          message?: string;
          result?: {
            chatId: string;
            assistantText: string;
            toolTrace: ToolTraceEntry[];
            pendingConfirmation: PendingConfirmation | null;
            orderPlaced?: { id?: string; status?: string } | null;
          };
        };

        if (event.type === "chat" && event.chatId) {
          setChatId(event.chatId);
        } else if (event.type === "tool" && event.entry) {
          collectedTools.push(event.entry);
          setLiveTools([...collectedTools]);
        } else if (event.type === "confirmation") {
          setPending(event.pending ?? null);
        } else if (event.type === "cart_updated") {
          void loadCart();
          void loadUsual();
        } else if (event.type === "text" && event.delta) {
          streamedText += event.delta;
          setLiveText(streamedText);
        } else if (event.type === "error") {
          setError(event.message ?? "Something went wrong.");
        } else if (event.type === "done" && event.result) {
          setChatId(event.result.chatId);
          setPending(event.result.pendingConfirmation);
          setLiveTools([]);
          setLiveText("");
          const replyText = event.result.assistantText || streamedText;
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}-${Math.random()}`,
              role: "assistant",
              content: replyText,
              toolCalls: event.result!.toolTrace,
            },
          ]);
          if (event.result.orderPlaced?.id) {
            watchOrderInChat(
              event.result.orderPlaced.id,
              event.result.orderPlaced.status ?? "PLACED",
            );
          }
          if (speakReplies && ttsSupported && replyText && typeof window !== "undefined") {
            try {
              window.speechSynthesis.cancel();
              const utter = new SpeechSynthesisUtterance(replyText.slice(0, 400));
              utter.lang = "en-IN";
              window.speechSynthesis.speak(utter);
            } catch {
              // Ignore speech synthesis errors
            }
          }
        }
      }
    }
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending || confirming) return;
    setError(null);
    setSending(true);
    setLiveTools([]);
    setLiveText("");
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", content: trimmed },
    ]);
    setInput("");

    try {
      const res = await fetch("/api/genie/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ chatId, message: trimmed }),
      });
      if (res.status === 401) {
        setUnauth(true);
        return;
      }
      if (!res.ok) {
        const data = (await res.json()) as { error?: { message?: string } };
        setError(data.error?.message ?? "Failed to send message.");
        return;
      }
      await consumeSse(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setSending(false);
    }
  }

  async function handleConfirm(action: "confirm" | "cancel") {
    if (!pending || confirming || sending) return;
    setError(null);
    setConfirming(true);
    setLiveTools([]);
    setLiveText("");
    try {
      const res = await fetch("/api/genie/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ chatId: pending.chatId, action }),
      });
      if (action === "cancel") {
        setPending(null);
        return;
      }
      if (!res.ok) {
        const data = (await res.json()) as { error?: { message?: string } };
        setError(data.error?.message ?? "Failed to confirm order.");
        return;
      }
      await consumeSse(res);
      void loadCart();
      void loadUsual();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Confirmation failed.");
    } finally {
      setConfirming(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  if (unauth) {
    return (
      <main className="container">
        <div className="card" style={{ maxWidth: 480, margin: "2rem auto" }}>
          <h1 style={{ marginTop: 0 }}>Please log in</h1>
          <p className="muted">Sign in to order food with Twiggy Genie.</p>
          <Link href="/login" className="btn btn-primary">
            Go to Login
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="container">
      {error && <div className="alert alert-error">{error}</div>}
      <div className="chat-grid">
        {/* Chat Column */}
        <section className="card chat-panel" aria-label="Genie chat">
          <div
            className="row"
            style={{
              padding: "0.75rem 1rem",
              borderBottom: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
              <Sparkles size={18} color="var(--accent)" />
              <strong>Twiggy Genie</strong>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setChatId(undefined);
                setMessages([]);
                setPending(null);
                setLiveTools([]);
              }}
            >
              New chat
            </button>
          </div>

          <div className="chat-messages">
            {messages.length === 0 && (
              <div style={{ margin: "auto", textAlign: "center", maxWidth: 420 }}>
                <p style={{ fontWeight: 600, marginBottom: "0.35rem" }}>
                  What are you craving today?
                </p>
                <p className="muted" style={{ marginTop: 0 }}>
                  Try: &ldquo;spicy veg dinner under 300 in 30 minutes&rdquo; or
                  &ldquo;bina peanut ke biryani chahiye&rdquo;.
                </p>
                <div className="chip-group" style={{ justifyContent: "center" }}>
                  {[
                    "Spicy food under 300",
                    "Veg biryani in 30 minutes",
                    "View my cart",
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="chip"
                      onClick={() => void sendMessage(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`msg ${m.role === "user" ? "msg-user" : "msg-assistant"}`}>
                <div>{m.content}</div>
                {m.toolCalls && m.toolCalls.length > 0 && (
                  <details className="tool-trace">
                    <summary>
                      {m.toolCalls.length} tool call{m.toolCalls.length === 1 ? "" : "s"}
                    </summary>
                    {m.toolCalls.map((t, idx) => (
                      <div key={idx} className="tool-trace-item">
                        <div className="row">
                          <strong>{t.name}</strong>
                          <span className={t.ok ? "badge badge-success" : "badge badge-danger"}>
                            {t.ok ? "OK" : "ERR"}
                          </span>
                        </div>
                        <div className="muted" style={{ fontSize: "0.73rem" }}>
                          args: {JSON.stringify(t.args)}
                        </div>
                        <div>{t.summary}</div>
                      </div>
                    ))}
                  </details>
                )}
              </div>
            ))}

            {(sending || confirming) && (
              <div className="msg msg-assistant">
                {liveText ? (
                  <div>{liveText}</div>
                ) : (
                  <div className="muted">
                    {confirming ? "Confirming order via MCP..." : "Thinking & checking MCP tools..."}
                  </div>
                )}
                {liveTools.length > 0 && (
                  <details className="tool-trace" open>
                    <summary>{liveTools.length} tool call(s) so far</summary>
                    {liveTools.map((t, idx) => (
                      <div key={idx} className="tool-trace-item">
                        <strong>{t.name}</strong>: {t.summary}
                      </div>
                    ))}
                  </details>
                )}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Authoritative Confirm Card built from preview_order result */}
          {pending && (
            <div className="confirm-card" role="region" aria-label="Order confirmation">
              <div className="row" style={{ marginBottom: "0.4rem" }}>
                <strong>
                  {pending.stage === "ACK_WARNINGS"
                    ? "Final Warning Confirmation"
                    : "Confirm your order"}
                </strong>
                <span className="badge badge-accent">₹{pending.preview.total}</span>
              </div>
              {pending.stage === "ACK_WARNINGS" && (
                <div className="alert alert-warn" style={{ marginBottom: "0.5rem" }}>
                  {pending.preview.warnings.includes("HIGH_VALUE") && (
                    <div>High-value order: total exceeds ₹2000.</div>
                  )}
                  {pending.preview.warnings.includes("OVER_BUDGET") && (
                    <div>Over budget: total exceeds your profile budget.</div>
                  )}
                </div>
              )}
              <ul style={{ margin: "0 0 0.5rem", paddingLeft: "1.1rem", fontSize: "0.88rem" }}>
                {pending.preview.items.map((item) => (
                  <li key={item.dish_id}>
                    {item.quantity} × {item.name} — ₹{item.line_total}
                  </li>
                ))}
              </ul>
              <div className="muted" style={{ fontSize: "0.82rem", marginBottom: "0.6rem" }}>
                ETA: {pending.preview.eta_minutes} min • Deliver to: {pending.preview.address}
              </div>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={confirming}
                  onClick={() => void handleConfirm("confirm")}
                >
                  {pending.stage === "ACK_WARNINGS"
                    ? "Yes, acknowledge & place order"
                    : "Confirm order"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={confirming}
                  onClick={() => void handleConfirm("cancel")}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <form className="chat-input-bar" onSubmit={onSubmit}>
            <button
              type="button"
              className={`btn btn-sm ${listening ? "btn-danger" : "btn-secondary"}`}
              onClick={toggleVoiceInput}
              disabled={sending || confirming}
              title={
                !voiceSupported
                  ? "Voice input not supported in this browser"
                  : listening
                    ? "Stop listening"
                    : "Voice input (en-IN / Hinglish)"
              }
              aria-label={
                !voiceSupported
                  ? "Voice input not supported"
                  : listening
                    ? "Stop listening"
                    : "Voice input"
              }
            >
              {listening ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
            {ttsSupported && (
              <button
                type="button"
                className={`btn btn-sm ${speakReplies ? "btn-primary" : "btn-secondary"}`}
                onClick={() => {
                  if (speakReplies && typeof window !== "undefined") {
                    window.speechSynthesis.cancel();
                  }
                  setSpeakReplies((v) => !v);
                }}
                title={speakReplies ? "Mute spoken replies" : "Speak replies"}
                aria-label={speakReplies ? "Mute spoken replies" : "Speak replies"}
              >
                {speakReplies ? <Volume2 size={16} /> : <VolumeX size={16} />}
              </button>
            )}
            <input
              className="input"
              placeholder={
                pending
                  ? 'Type "yes" or click Confirm above...'
                  : listening
                    ? "Listening..."
                    : "Ask Genie for food..."
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending || confirming}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={sending || confirming || !input.trim()}
              aria-label="Send message"
            >
              <Send size={16} />
            </button>
          </form>
        </section>

        {/* Right Sidebar: Live Cart + Your Usual */}
        <aside className="stack">
          <div className="card">
            <div className="row" style={{ marginBottom: "0.65rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                <ShoppingCart size={16} color="var(--accent)" />
                <strong>Live Cart</strong>
              </div>
              {cart && cart.total > 0 && (
                <span className="badge badge-accent">₹{cart.total}</span>
              )}
            </div>
            {!cart || cart.items.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Your cart is empty.
              </p>
            ) : (
              <div className="stack">
                {cart.restaurant && (
                  <div className="muted" style={{ fontSize: "0.82rem" }}>
                    From <strong>{cart.restaurant.name}</strong> • ETA {cart.etaMinutes} min
                  </div>
                )}
                {cart.items.map((item) => (
                  <div key={item.dishId} className="row" style={{ fontSize: "0.9rem" }}>
                    <span>
                      {item.quantity} × {item.name}
                    </span>
                    <strong>₹{item.lineTotal}</strong>
                  </div>
                ))}
                {cart.maxTotal !== null && cart.maxTotal !== undefined && (
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    Chat limit: ₹{cart.maxTotal}
                  </div>
                )}
                {cart.warnings.map((w) => (
                  <span key={w} className="badge badge-warn">
                    {w}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <strong style={{ display: "block", marginBottom: "0.5rem" }}>
              Your usual
            </strong>
            {usual.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Order once and your policy-safe favorites will appear here.
              </p>
            ) : (
              <div className="stack">
                {usual.map((d) => (
                  <div key={d.dishId} className="row" style={{ fontSize: "0.86rem" }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{d.name}</div>
                      <div className="muted" style={{ fontSize: "0.78rem" }}>
                        {d.restaurantName} • ₹{d.price} • {d.etaMinutes}m
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={sending}
                      onClick={() =>
                        void sendMessage(`Add ${d.name} from ${d.restaurantName}`)
                      }
                    >
                      Add
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
