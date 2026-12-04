import { NextRequest, NextResponse } from "next/server";
import { nearbyPharmacies } from "../../../lib/nexus/tools/places";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const lat = parseFloat(searchParams.get("lat") ?? "");
  const lng = parseFloat(searchParams.get("lng") ?? "");

  const apiKey = process.env.GOOGLE_MAPS_API_KEY;

  if (!apiKey || isNaN(lat) || isNaN(lng)) {
    return NextResponse.json({ pharmacies: [], demo: !apiKey });
  }

  try {
    return NextResponse.json({ pharmacies: await nearbyPharmacies(lat, lng) });
  } catch (err) {
    const msg = (err as Error).message;
    console.error("[pharmacy]", msg);
    return NextResponse.json({ pharmacies: [], error: msg }, { status: 500 });
  }
}
