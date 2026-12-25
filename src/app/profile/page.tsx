"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = [
  { value: "nonveg", label: "Non-veg" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "veg", label: "Veg" },
  { value: "jain", label: "Jain" },
] as const;
const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

interface ProfileData {
  diet: "nonveg" | "eggetarian" | "veg" | "jain";
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  defaultBudget: number | null;
  sessionConstraints: {
    allergens: string[];
    diet: string | null;
    maxTotal: number | null;
    expiresAt: string;
  } | null;
}

export default function ProfilePage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [unauth, setUnauth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [diet, setDiet] = useState<ProfileData["diet"]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("");
  const [sessionConstraints, setSessionConstraints] =
    useState<ProfileData["sessionConstraints"]>(null);

  async function loadProfile() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/profile", { credentials: "include" });
      if (res.status === 401) {
        setUnauth(true);
        return;
      }
      const data = (await res.json()) as {
        profile?: ProfileData;
        error?: { message?: string };
      };
      if (!res.ok || !data.profile) {
        setError(data.error?.message ?? "Failed to load profile.");
        return;
      }
      const p = data.profile;
      setCity(p.city);
      setAddress(p.address);
      setLat(String(p.lat));
      setLng(String(p.lng));
      setDiet(p.diet);
      setAllergens(p.allergens);
      setDefaultBudget(p.defaultBudget !== null ? String(p.defaultBudget) : "");
      setSessionConstraints(p.sessionConstraints);
    } catch {
      setError("Network error while loading profile.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProfile();
  }, []);

  function toggleAllergen(a: string) {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const latNum = lat.trim() ? Number.parseFloat(lat) : undefined;
      const lngNum = lng.trim() ? Number.parseFloat(lng) : undefined;
      const budgetNum = defaultBudget.trim() ? Number.parseInt(defaultBudget, 10) : null;
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          city,
          address: address.trim(),
          lat: Number.isFinite(latNum) ? latNum : undefined,
          lng: Number.isFinite(lngNum) ? lngNum : undefined,
          diet,
          allergens,
          defaultBudget: budgetNum && budgetNum > 0 ? budgetNum : null,
        }),
      });
      const data = (await res.json()) as {
        profile?: ProfileData;
        error?: { message?: string };
      };
      if (!res.ok || !data.profile) {
        setError(data.error?.message ?? "Failed to update profile.");
        return;
      }
      setLat(String(data.profile.lat));
      setLng(String(data.profile.lng));
      setSessionConstraints(data.profile.sessionConstraints);
      setNotice("Profile saved.");
    } catch {
      setError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function handleResetConstraints() {
    setResetting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/profile/constraints/reset", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: { message?: string } };
        setError(data.error?.message ?? "Could not reset chat constraints.");
        return;
      }
      setSessionConstraints(null);
      setNotice("Chat constraints cleared.");
    } catch {
      setError("Network error while resetting constraints.");
    } finally {
      setResetting(false);
    }
  }

  if (unauth) {
    return (
      <main className="container">
        <div className="card" style={{ maxWidth: 480, margin: "2rem auto" }}>
          <h1 style={{ marginTop: 0 }}>Please log in</h1>
          <p className="muted">You need to be signed in to manage your profile.</p>
          <Link href="/login" className="btn btn-primary">
            Go to Login
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="container" style={{ maxWidth: 740 }}>
      <h1>Profile & Safety Rules</h1>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {loading ? (
        <div className="card muted">Loading profile...</div>
      ) : (
        <div className="stack">
          <form className="card" onSubmit={handleSave}>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="city">City</label>
                <select
                  id="city"
                  className="input"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="diet">Diet</label>
                <select
                  id="diet"
                  className="input"
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as ProfileData["diet"])}
                >
                  {DIETS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor="address">Delivery address</label>
              <input
                id="address"
                className="input"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="lat">Latitude</label>
                <input
                  id="lat"
                  className="input"
                  type="number"
                  step="any"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="lng">Longitude</label>
                <input
                  id="lng"
                  className="input"
                  type="number"
                  step="any"
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <label>Allergens</label>
              <div className="chip-group">
                {ALLERGENS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`chip ${allergens.includes(a) ? "selected" : ""}`}
                    onClick={() => toggleAllergen(a)}
                  >
                    {a.replace("_", " ")}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor="budget">Default budget (₹, optional)</label>
              <input
                id="budget"
                className="input"
                type="number"
                min={1}
                placeholder="No budget warning"
                value={defaultBudget}
                onChange={(e) => setDefaultBudget(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : "Save profile"}
            </button>
          </form>

          <section className="card">
            <div className="row" style={{ flexWrap: "wrap" }}>
              <div>
                <h2 style={{ margin: "0 0 0.25rem", fontSize: "1.1rem" }}>
                  Active chat constraints
                </h2>
                <p className="muted" style={{ margin: 0 }}>
                  Constraints added during chat can only tighten your profile and expire after 2 hours.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleResetConstraints}
                disabled={resetting || !sessionConstraints}
              >
                {resetting ? "Resetting..." : "Reset chat constraints"}
              </button>
            </div>
            <div style={{ marginTop: "0.75rem" }}>
              {sessionConstraints ? (
                <div className="chip-group">
                  {sessionConstraints.diet && (
                    <span className="badge badge-accent">Diet: {sessionConstraints.diet}</span>
                  )}
                  {sessionConstraints.allergens.map((a) => (
                    <span key={a} className="badge badge-warn">
                      No {a.replace("_", " ")}
                    </span>
                  ))}
                  {sessionConstraints.maxTotal !== null && (
                    <span className="badge badge-accent">
                      Max total: ₹{sessionConstraints.maxTotal}
                    </span>
                  )}
                </div>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  No active chat constraints.
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
