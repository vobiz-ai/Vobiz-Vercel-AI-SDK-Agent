# Vobiz agent with the Vercel AI SDK

A small Next.js chat app that lets an AI model use your Vobiz account through the Vobiz MCP Server, built with the Vercel AI SDK and ready to deploy to Vercel.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fvobiz-ai%2FVobiz-Vercel-AI-SDK-Agent&env=VOBIZ_MCP_URL,OPENAI_API_KEY&envDescription=VOBIZ_MCP_URL%20is%20the%20Streamable%20HTTP%20URL%20of%20the%20%40vobiz%2Fmcp%20http%20server%20you%20run.%20OPENAI_API_KEY%20is%20your%20OpenAI%20key.&envLink=https%3A%2F%2Fgithub.com%2Fvobiz-ai%2FVobiz-Vercel-AI-SDK-Agent%23configuration&project-name=vobiz-ai-sdk-agent&repository-name=Vobiz-Vercel-AI-SDK-Agent)

## How it works

```mermaid
flowchart LR
  UI["Browser<br/>useChat"] -->|POST /api/chat| Route["Next.js route<br/>streamText"]
  Route -->|tools| MCP{"Vobiz MCP Server"}
  Route -->|prompt + tools| LLM["Model<br/>OpenAI or AI Gateway"]
  MCP -->|local dev: stdio| Local["npx @vobiz/mcp"]
  MCP -->|Vercel: Streamable HTTP| Remote["@vobiz/mcp http<br/>you run"]
  Local --> API["Vobiz REST API"]
  Remote --> API
```

1. The page (`app/page.tsx`) uses `useChat` from `@ai-sdk/react` and posts messages to `/api/chat`.
2. The route (`app/api/chat/route.ts`) opens a Vobiz MCP client with `createMCPClient` from `@ai-sdk/mcp`, hands the Vobiz tools to `streamText`, and streams the answer back. The client closes when the answer ends.
3. Where the tools come from depends on one variable:
   - `VOBIZ_MCP_URL` unset: the route starts `npx -y @vobiz/mcp` as a local process (stdio). Use this on your machine.
   - `VOBIZ_MCP_URL` set: the route connects over Streamable HTTP to a `@vobiz/mcp http` server you run. Use this on Vercel, where serverless functions can't start a long-lived local process.

## Prerequisites

- Node.js 22.9 or later.
- A Vobiz account and its Auth ID / Auth Token from the [Vobiz console](https://console.vobiz.ai).
- An OpenAI API key, or a [Vercel AI Gateway](https://vercel.com/ai-gateway) key.

## Quickstart (local)

```bash
git clone https://github.com/vobiz-ai/Vobiz-Vercel-AI-SDK-Agent.git
cd Vobiz-Vercel-AI-SDK-Agent
npm install
cp .env.example .env.local   # then fill in VOBIZ_AUTH_ID, VOBIZ_AUTH_TOKEN, OPENAI_API_KEY
npm run dev
```

Open http://localhost:3000 and ask "What is my Vobiz account balance?". The first request takes a few seconds longer while `npx` downloads `@vobiz/mcp`.

Check your setup from the terminal (read-only, no browser needed):

```bash
npm run smoke
```

You can also call the route directly:

```bash
curl -N http://localhost:3000/api/chat \
  -H 'content-type: application/json' \
  -d '{"messages":[{"id":"1","role":"user","parts":[{"type":"text","text":"What is my Vobiz account balance?"}]}]}'
```

## Deploy to Vercel

Vercel functions need the Streamable HTTP option.

1. Run the Vobiz MCP Server in HTTP mode on a host you control that serves HTTPS (a VM, a container platform, or a tunnel while testing):

   ```bash
   # Generate a 48-character path secret
   export VOBIZ_HTTP_SECRET=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
   VOBIZ_AUTH_ID=MA_XXXXXXXX VOBIZ_AUTH_TOKEN=YOUR_AUTH_TOKEN HOST=0.0.0.0 PORT=3000 \
     npx -y @vobiz/mcp@1.4.3 http
   ```

   The MCP endpoint is `https://<your-host>/mcp/<VOBIZ_HTTP_SECRET>`. Over HTTP the server offers read-only tools unless you set `VOBIZ_REMOTE_ALLOW_CALLS=true`.
2. Click **Deploy with Vercel** above, or import the repo in the Vercel dashboard.
3. Set `VOBIZ_MCP_URL` to the endpoint from step 1 and `OPENAI_API_KEY` to your key. To use AI Gateway instead, set `AI_MODEL` to a `provider/model` ID such as `openai/gpt-5.4-mini`; on Vercel the gateway can authenticate with OIDC.

Treat `VOBIZ_MCP_URL` like a password: anyone with the URL can act on your Vobiz account. Your deployed chat page can do the same, so put it behind [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection) or your own sign-in before you share the link.

## Configuration

| Variable | Required | Default | Description |
|---|---|---|---|
| `AI_MODEL` | No | `gpt-5.4-mini` | Bare ID uses OpenAI. `provider/model` uses Vercel AI Gateway. |
| `OPENAI_API_KEY` | For OpenAI | | Your OpenAI key. |
| `AI_GATEWAY_API_KEY` | For AI Gateway outside Vercel | | Vercel AI Gateway key. Not needed on Vercel (OIDC). |
| `VOBIZ_MCP_URL` | On Vercel | | `https://<host>/mcp/<VOBIZ_HTTP_SECRET>` of your `@vobiz/mcp http` server. When set, stdio is not used. |
| `VOBIZ_AUTH_ID` | For stdio | | Vobiz Auth ID (`MA_...`). |
| `VOBIZ_AUTH_TOKEN` | For stdio | | Vobiz Auth Token. |
| `VOBIZ_READ_ONLY` | No | `true` in `.env.example` | Offer only read-only tools to the model. |
| `VOBIZ_ENABLE_CALLS` | No | `false` | Allow call tools. See below. |
| `VOBIZ_ENABLE_MESSAGING` | No | `false` | Allow messaging tools. |
| `VOBIZ_ENABLE_PROVISIONING` | No | `false` | Allow account changes (numbers, trunks, applications). |

With stdio, every `VOBIZ_*` variable (except `VOBIZ_MCP_URL`) is passed to `@vobiz/mcp`, so all of its settings work here, including `VOBIZ_TOOLSETS`. With HTTP, set them on the server you run instead. The [Vobiz MCP Server docs](https://www.vobiz.ai/docs/resources/vobiz-mcp) list every setting.

## Let the agent place calls

Calls placed by the agent are real phone calls to real people, and they are billed to your Vobiz account. They stay off until you opt in.

Local (stdio), in `.env.local`:

```bash
VOBIZ_READ_ONLY=false
VOBIZ_ENABLE_CALLS=true
VOBIZ_DEFAULT_ANSWER_URL=https://your-host.example/answer
# Guardrails: keep these tight
VOBIZ_ALLOWED_DESTINATIONS=+91XXXXXXXXXX       # exact numbers the agent may call
VOBIZ_ALLOWED_COUNTRY_CODES=91
VOBIZ_MAX_CALLS_PER_HOUR=5
VOBIZ_MAX_CALL_DURATION_SEC=120
```

Vercel (HTTP): set `VOBIZ_ENABLE_CALLS=true`, `VOBIZ_REMOTE_ALLOW_CALLS=true` and the same guardrails on the `@vobiz/mcp http` server, not in Vercel.

Even when enabled, the Vobiz MCP Server asks the model for `confirm: true` on calls, messages and account changes, and the system prompt (`lib/prompt.ts`) tells the model to wait for your go-ahead. Messaging (`VOBIZ_ENABLE_MESSAGING`) and account changes (`VOBIZ_ENABLE_PROVISIONING`) work the same way.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the app on http://localhost:3000. |
| `npm run build` | Production build. |
| `npm run lint` | ESLint. |
| `npm run typecheck` | TypeScript, no emit. |
| `npm test` | Offline unit tests (no credentials needed). |
| `npm run smoke` | Live, read-only: connects to Vobiz, calls `get_account_balance`, then asks the model one question. Skips when credentials are missing. |

## Troubleshooting

- **"Set VOBIZ_AUTH_ID and VOBIZ_AUTH_TOKEN (or VOBIZ_MCP_URL)"**: fill in `.env.local` and restart `npm run dev`.
- **"On Vercel, set VOBIZ_MCP_URL"**: Vercel can't run the stdio server. Run `@vobiz/mcp http` and set its URL.
- **"VOBIZ_MCP_URL must end in /mcp/<VOBIZ_HTTP_SECRET>"**: copy the full URL, including the secret.
- **"Could not connect to the Vobiz MCP Server"**: check that the HTTP server is running and reachable from the internet (`curl https://<host>/health` returns `{"ok":true}`).
- **"Incorrect API key provided"** or another model error: check `OPENAI_API_KEY` or `AI_GATEWAY_API_KEY`. In development the chat shows the real error; in production it shows "An error occurred." and the details go to the server log.
- **The agent says a tool is disabled**: that tool needs an opt-in flag. See "Let the agent place calls".
- **First local request is slow**: `npx` is downloading `@vobiz/mcp`. Later requests reuse the cache.

## Links

- [Vobiz MCP Server](https://www.vobiz.ai/docs/resources/vobiz-mcp)
- [Vobiz Agent Skills](https://www.vobiz.ai/docs/resources/skills)
- [Vobiz API authentication](https://www.vobiz.ai/docs/api-reference/authentication)
- [Vobiz console](https://console.vobiz.ai)
- [Vercel AI SDK](https://ai-sdk.dev/docs)

For chat apps such as Claude or ChatGPT, see the [Vobiz MCP Server docs](https://www.vobiz.ai/docs/resources/vobiz-mcp) for the hosted connector.

## License

MIT. See [LICENSE](LICENSE).
