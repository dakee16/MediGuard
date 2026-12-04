// Nearby pharmacies via Places API (New) searchNearby (legacy nearbysearch can't be enabled on new projects).
// Real pharmacies, but stock is ALWAYS unknown and price null: a Maps listing never establishes stock.
import type { Listing } from "../types";

export interface Pharmacy {
  id: string;
  name: string;
  address: string;
  rating?: number;
  open: boolean | null;
  hours?: string;
  distance: string; // "1.2 mi"
  lat: number;
  lng: number;
}

/** Haversine distance in miles. */
export function distMiles(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface NewPlace {
  id: string;
  displayName?: { text?: string };
  shortFormattedAddress?: string;
  rating?: number;
  location?: { latitude?: number; longitude?: number };
  currentOpeningHours?: { openNow?: boolean };
}

export function toPharmacies(places: NewPlace[], lat: number, lng: number): Pharmacy[] {
  return places
    .map((p): Pharmacy | null => {
      const pLat = p.location?.latitude;
      const pLng = p.location?.longitude;
      if (typeof pLat !== "number" || typeof pLng !== "number") return null;
      const open = p.currentOpeningHours?.openNow ?? null;
      return {
        id: p.id,
        name: p.displayName?.text ?? "Pharmacy",
        address: p.shortFormattedAddress ?? "",
        rating: p.rating,
        open,
        hours: open === true ? "Open now" : open === false ? "Closed" : undefined,
        distance: `${distMiles(lat, lng, pLat, pLng).toFixed(1)} mi`,
        lat: pLat,
        lng: pLng,
      };
    })
    .filter((p): p is Pharmacy => p !== null)
    .sort((a, b) => parseFloat(a.distance) - parseFloat(b.distance));
}

/** [] when no server key is configured; throws with Google's message on failure. */
export async function nearbyPharmacies(lat: number, lng: number): Promise<Pharmacy[]> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return [];
  const res = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.shortFormattedAddress,places.rating,places.location,places.currentOpeningHours.openNow",
    },
    body: JSON.stringify({
      includedTypes: ["pharmacy"],
      excludedPrimaryTypes: ["veterinary_care"], // vet hospitals carry the "pharmacy" type too
      maxResultCount: 20,
      rankPreference: "DISTANCE",
      locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius: 4000 } },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Places API (New) ${res.status}: ${data.error?.message ?? "request failed"}`);
  return toPharmacies(data.places ?? [], lat, lng);
}

export const pharmacyToListing = (p: Pharmacy, drug: string): Listing => ({
  id: `PL-${p.id}`,
  seller: p.name,
  type: "local",
  licensed: true,
  drug,
  strength: "",
  formulation: "",
  quantity: 0,
  price: null,
  stock_status: "unknown",
  checked_at: new Date().toISOString(),
  distance_mi: parseFloat(p.distance),
  note: "Real pharmacy (Google Places). Stock and price unknown — call to confirm.",
});
