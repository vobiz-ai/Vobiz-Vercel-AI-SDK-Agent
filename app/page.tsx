"use client";

import { useChat } from "@ai-sdk/react";
import { useState } from "react";

const EXAMPLES = ["What is my Vobiz account balance?", "List my phone numbers", "Show my last 5 call records"];

export default function Chat() {
  const [input, setInput] = useState("");
  const { messages, sendMessage, status, error } = useChat();
  const busy = status === "submitted" || status === "streaming";

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    sendMessage({ text });
    setInput("");
  };

  return (
    <main className="chat">
      <header>
        <h1>Vobiz agent</h1>
        <p>Ask about your Vobiz account. Tools come from the Vobiz MCP Server and are read-only by default.</p>
      </header>

      {messages.length === 0 && (
        <div className="examples">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" onClick={() => send(e)}>
              {e}
            </button>
          ))}
        </div>
      )}

      <ol className="messages">
        {messages.map((m) => (
          <li key={m.id} className={m.role}>
            <strong>{m.role === "user" ? "You" : "Agent"}</strong>
            {m.parts.map((part, i) => {
              if (part.type === "text") return <p key={i}>{part.text}</p>;
              if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
                const name = "toolName" in part ? part.toolName : part.type.slice(5);
                const state = "state" in part ? part.state : "";
                return (
                  <details key={i} className="tool">
                    <summary>
                      Tool: {name} <span>{state}</span>
                    </summary>
                    <pre>{JSON.stringify("output" in part ? part.output : "input" in part ? part.input : part, null, 2)}</pre>
                  </details>
                );
              }
              return null;
            })}
          </li>
        ))}
      </ol>

      {error && <p className="error">Something went wrong: {error.message}</p>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          value={input}
          placeholder="What is my Vobiz account balance?"
          onChange={(e) => setInput(e.currentTarget.value)}
          aria-label="Message"
        />
        <button type="submit" disabled={busy || !input.trim()}>
          {busy ? "Working..." : "Send"}
        </button>
      </form>
    </main>
  );
}
