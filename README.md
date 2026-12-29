# TRIBUNAL — Think it through.

Tribunal is a Next.js and TypeScript debate workspace. The Advocate and Critic stream arguments in parallel. The Auditor checks both sides, then the Judge synthesizes a verdict. Confidence is the judge model’s estimate on a 0–100 scale. A score of 1 displays as 1%. Invalid scores display as unavailable. Only the displayed percentage is rounded.

## Local setup

Use Node.js 24 and pnpm 10. The production build uses Next.js Google fonts and may need network access. Model credentials are optional for all checks below.

```bash
git clone https://github.com/lavanHarsha/tribunal_ai
cd tribunal_ai
pnpm install --frozen-lockfile
pnpm run dev
```

Open [localhost:3000](http://localhost:3000). To serve a production build locally, run `pnpm run build` followed by `pnpm run start`.

## Provider modes

**Server mode** uses at least one of `GROQ_API_KEY`, `NVIDIA_API_KEY` or `GEMINI_API_KEY` in an untracked `.env.local`. Set all three for the default routing. Optional model overrides are `GROQ_MODEL`, `NVIDIA_MODEL` and `GEMINI_MODEL`. Restart the server after changing configuration.

| Stage | Default Provider | Model / Endpoint |
| :--- | :--- | :--- |
| **Intake Triage** | Groq | `openai/gpt-oss-120b` |
| **Advocate (FOR)** | Groq | `openai/gpt-oss-120b` |
| **Critic (AGAINST)** | NVIDIA NIM | `nvidia/nemotron-3-super-120b-a12b` |
| **Auditor** | Groq | `openai/gpt-oss-120b` |
| **Judge** | Gemini | `gemini-3.6-flash` |

**Bring your own key** in Settings routes every stage exclusively to Gemini. The browser stores the key in local storage and sends it to the application server for each request. Remove it in Settings when using a shared device. A malformed supplied key cannot switch a request to a server account.

## Failure and recovery

- Each logical model call has **at most three requests in 27 seconds**, including backoff. The two sides run concurrently, so four sequential stages have a combined budget of 108 seconds within the 120-second route. A single-agent retry has a 60-second route limit.
- The router tries the preferred configured provider first. Other configured targets are considered in Groq, NVIDIA, Gemini order, skipping duplicates. Transient failures such as 429 and 503 allow waits of 600 ms and 1,200 ms. The last request uses a distinct alternative when available, with its own model. A single provider can use all three attempts. Invalid requests and rejected credentials stop immediately.
- Streaming stops automatic retries as soon as text appears. A cutoff leaves the partial text visible and marked incomplete. Cancelling interrupts the active request. A failed argument blocks the audit and verdict. A failed audit blocks the verdict.
- **Retry analysis** runs only that agent. Replacing either argument clears its audit and verdict. Retrying the Auditor clears the verdict. These changes take effect before the request starts, even if it fails. The single-agent API cannot request just a new verdict. Choose **Rerun full debate** to generate all stages again and replace this history entry. Each deliberate rerun may incur provider charges.
- History keeps up to 25 debates in this browser’s `tribunal.history.v1` local storage. It includes questions, refined propositions when available, agent text, errors and verdicts. Retries reuse the saved ID. Storage is best effort and private browsing or quota limits can prevent saving. There is no account synchronization. Older numeric scores are preserved as saved.

## Checks and local fixture demo

```bash
pnpm test
pnpm exec tsc --noEmit
pnpm run build
pnpm smoke
```

Run TypeScript separately because this project skips type validation in the Next.js build. Vitest uses synthetic prompts, mocked provider HTTP responses and fake timers. Route tests pass requests through the actual handlers and NDJSON client. To isolate the recurring 429 regression, run the following command.

```bash
pnpm test tests/provider.test.ts -t "caps persistent 429s"
```

Both streaming and JSON must stop after three requests with one terminal failure and no pending timers, with or without a second configured key.

**Browser fixture only.** After building, `pnpm smoke` uses installed Chrome at 1440 and 390 pixels. Set `BROWSER_CHANNEL=msedge` for installed Edge. Playwright serves built files inside isolated browser contexts, replaces debate requests with synthetic streams and blocks other network requests. No running server, real account or paid call is needed.

```bash
node tests/smoke.mjs --demo
```

Watch the desktop fixture stream two sides and reopen a legacy entry with a failed Critic. Enter retries and fails, Space retries and succeeds. The old audit disappears and **Verdict out of date** survives reload. The script cancels an audit, switches to history during a delayed run, then explicitly reruns the full debate. The new fixture verdict displays 1%.
