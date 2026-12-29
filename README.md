# Tribunal AI

Tribunal is an AI debate workspace for exploring a question before taking a position. Follow the case for and against as both sides stream in, see where the arguments hold up under scrutiny, and read a verdict that explains the deciding points.

**[Open Tribunal AI](https://tribunalai.vercel.app/)** and enter a question to start a debate in your browser.

## How a debate works

1. **Ask a question.** Tribunal turns it into a neutral proposition.
2. **Read both sides.** The Advocate and Critic develop their arguments in parallel.
3. **Check the reasoning.** The Auditor reviews both arguments for unsupported claims, logical gaps, and unresolved questions.
4. **Read the verdict.** The Judge weighs the arguments and the audit. The confidence score is the Judge’s own estimate on a 0–100 scale.

If a response cuts out, you can still read the partial text and choose **Retry analysis** on that perspective. Changing an argument clears its audit and verdict. Choose **Rerun full debate** to generate a fresh verdict and its supporting arguments. Recent debates are stored in your browser and can be cleared from the sidebar.

## For developers

### Local setup

You’ll need Node.js 24 and pnpm 10.

```sh
git clone https://github.com/lavanHarsha/tribunal_ai.git
cd tribunal_ai
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). To run a debate, add a Gemini API key under **Settings → BYOK**, or copy [`.env.example`](.env.example) to `.env.local`, set at least one server key, and restart the server. Leave unused keys blank.

### Providers

| Stage | Preferred provider | Default model |
| --- | --- | --- |
| Intake, Advocate, Auditor | Groq | `openai/gpt-oss-120b` |
| Critic | NVIDIA NIM | `nvidia/nemotron-3-super-120b-a12b` |
| Judge | Google Gemini | `gemini-3.6-flash` |

Set `GROQ_API_KEY`, `NVIDIA_API_KEY`, or `GEMINI_API_KEY` for server mode. Each missing provider is skipped in favor of an available one. Override the defaults with `GROQ_MODEL`, `NVIDIA_MODEL`, or `GEMINI_MODEL`.

With **BYOK**, every stage uses Gemini with your key. Tribunal stores that key in your browser and sends it to the application server with each debate request.

### Architecture and checks

The Next.js route handlers stream newline-delimited JSON to the React client. The provider router gives each model call up to three requests within a 27-second deadline, including backoff. Server mode can switch providers once for a transient failure. Once text starts streaming, the router leaves recovery to the user to avoid duplicating partial output.

```sh
pnpm test
pnpm exec tsc --noEmit
pnpm build
```

After building, run `pnpm smoke` for a headless Chrome check. Run `node tests/smoke.mjs --demo` to watch the same recovery flow with synthetic responses. These checks use no model credentials. Next.js may need network access to fetch fonts during the build.
