# Live call test

Run these steps yourself, in order, to try the phone agent on real calls. Calls are real and billed to your Vobiz account. Use your own numbers.

You need:

- `.env.local` with `VOBIZ_AUTH_ID`, `VOBIZ_AUTH_TOKEN` and a working model (`OPENAI_API_KEY`, or `AI_MODEL=<provider/model>` with `AI_GATEWAY_API_KEY`). To test without an LLM key, set `AI_MODEL=scripted`: the agent then only reads your balance back.
- `cloudflared` (or another tunnel that gives you an https URL).
- `FROM_NUMBER`: a Vobiz number on your account, in E.164 (for example `+91XXXXXXXXXX`).
- `TO_NUMBER`: a phone you can answer, in E.164.

## 1. Start the app

```bash
npm install
npm run dev
```

It listens on http://localhost:3000. Leave it running.

## 2. Start a tunnel

In a second terminal:

```bash
cloudflared tunnel --url http://localhost:3000
```

Copy the `https://<random>.trycloudflare.com` URL it prints.

## 3. Set PUBLIC_URL

Add it to `.env.local` (no trailing slash), then restart `npm run dev`:

```bash
PUBLIC_URL=https://<random>.trycloudflare.com
```

Check that the routes answer through the tunnel. Unsigned requests are rejected, which is what you want:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$PUBLIC_URL/api/voice/answer"   # 401
```

## 4. Point a Vobiz application at the agent (console)

1. Open the [Vobiz console](https://console.vobiz.ai) and create an application (or edit a test one).
2. Answer URL: `<PUBLIC_URL>/api/voice/answer`, method `POST`.
3. Hangup URL: `<PUBLIC_URL>/api/voice/hangup`, method `POST`.
4. Set up auth credentials on the callback URLs, so Vobiz signs its webhooks. Without them the app rejects every webhook with `401`. To test without signatures for a few minutes, set `VOBIZ_WEBHOOK_SIGNATURE=verify_if_present` in `.env.local` and remove it afterwards.
5. Attach `FROM_NUMBER` to this application for the inbound test.

## 5. Outbound test

Dry run first. It prints what it would do and places no call:

```bash
npm run call -- --from FROM_NUMBER --to TO_NUMBER
```

Then place the call:

```bash
npm run call -- --from FROM_NUMBER --to TO_NUMBER --yes
```

Answer the phone. You hear the greeting. Ask "What is my Vobiz account balance?", then say "goodbye".

## 6. Inbound test

Call `FROM_NUMBER` (your Vobiz number) from any phone. Ask the same question, then say "goodbye".

## 7. What success looks like

The `npm run dev` terminal shows lines like these for each call:

```
[voice] call <CallUUID>: answered (outbound)
[voice] call <CallUUID>: turn 1 in 2400 ms
[voice] call <CallUUID>: caller said goodbye
[voice] call <CallUUID>: hung up (NORMAL_CLEARING)
```

`npm run call` prints the `make_call` result with `"accepted": true` and a `request_uuid`.

If something goes wrong:

| Log line | Fix |
|---|---|
| `rejected /api/voice/answer: no X-Vobiz-Signature-V3/V2 headers` | Set up auth credentials on the callback URLs (step 4.4). |
| `rejected ...: V3 signature mismatch` | `PUBLIC_URL` must match the URL in the console exactly, and `VOBIZ_AUTH_TOKEN` must belong to the same account. |
| `turn failed: ...` | Model or tool error. Check the model key. A turn longer than 8 seconds is cut short. |
| No `[voice]` lines at all | Vobiz can't reach the tunnel. Check `PUBLIC_URL` and that `cloudflared` is still running. |
| `FAIL: ... not_allowed` from `npm run call` | The destination or URL host was refused by the guardrails. Check `--to` and `PUBLIC_URL`. |

When you're done, stop the tunnel and `npm run dev`, and detach the number from the test application if you don't need it.
