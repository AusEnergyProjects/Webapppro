import { fleetRequest } from "@/lib/trade-fleet-api";

export const runtime = "edge";

export function GET(request: Request) { return fleetRequest(request, "mobile"); }
export function POST(request: Request) { return fleetRequest(request, "mobile"); }
