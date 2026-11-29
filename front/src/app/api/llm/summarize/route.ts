import type { NextRequest } from "next/server";
import { forwardRequestToLlm } from "@/lib/llmUpstreamProxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Réponses IA diffusées en continu + génération de PDF : jusqu'à 2 min (Vercel).
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  return forwardRequestToLlm(["summarize"], request);
}
