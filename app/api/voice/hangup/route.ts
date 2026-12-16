import { voice } from "@/lib/voice/default";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = (req: Request) => voice.hangup(req);
export const GET = (req: Request) => voice.hangup(req);
