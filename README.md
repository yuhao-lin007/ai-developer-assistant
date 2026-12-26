# AI Developer Assistant

Ask programming questions or run a multi-step code review.

## Architecture
| Part | Tech |
|---|---|
| UI | React + Vite, served as Worker static assets |
| API | Cloudflare Workers |
| LLM | Llama 3.3 70B on Workers AI |
| Coordination | Workflows: analyze, find issues, fix, save |
| Memory | D1 (last 10 messages replayed, full history browsable) |
| Abuse protection | Cloudflare rate limiting: 10 AI requests per IP per minute |

## Setup
    npm install
    npx wrangler login
    npx wrangler d1 create ai-dev-db    # paste database_id into wrangler.jsonc
    npm run db:local
    npm run dev                         # Workers AI calls count against your account, even locally

## Deploy
    npm run db:remote
    npm run deploy

## Limitations
- History is keyed to a random browser ID, not real authentication.
- Rate limiting is approximate and applies per client IP.

## Live demo
https://ai-developer-assistant.yuhao4399.workers.dev/
