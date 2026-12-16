import type { ModelMessage } from "ai";

interface CallState {
  messages: ModelMessage[];
  turns: number;
  noInput: number;
  touched: number;
}

/**
 * Conversation memory per CallUUID, kept in this process.
 * Good for a demo and for `next dev`. On Vercel, requests for one call can reach different
 * instances, so production needs a shared store (for example Redis) behind the same interface.
 */
export class CallMemory {
  private calls = new Map<string, CallState>();

  constructor(
    private readonly ttlMs = 60 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  private prune() {
    const t = this.now();
    for (const [id, s] of this.calls) if (t - s.touched > this.ttlMs) this.calls.delete(id);
  }

  private state(callId: string): CallState {
    this.prune();
    let s = this.calls.get(callId);
    if (!s) {
      s = { messages: [], turns: 0, noInput: 0, touched: this.now() };
      this.calls.set(callId, s);
    }
    s.touched = this.now();
    return s;
  }

  messages(callId: string): ModelMessage[] {
    return [...this.state(callId).messages];
  }

  turns(callId: string): number {
    return this.state(callId).turns;
  }

  /** Records one finished turn (the caller's message plus the agent's reply messages). */
  addTurn(callId: string, messages: ModelMessage[]): void {
    const s = this.state(callId);
    s.messages.push(...messages);
    s.turns += 1;
    s.noInput = 0;
  }

  /** Counts a silent Gather and returns the new count. */
  noInput(callId: string): number {
    return ++this.state(callId).noInput;
  }

  clear(callId: string): void {
    this.calls.delete(callId);
  }

  get size(): number {
    return this.calls.size;
  }
}
