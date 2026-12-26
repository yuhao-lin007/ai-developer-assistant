import { ask, Env, Msg, saveReply } from "./ai";
export { CodeReview } from "./workflow";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname, searchParams } = new URL(req.url);
    const owner = req.headers.get("x-owner-id");
    if (!owner) return Response.json({ error: "Missing owner" }, { status: 400 });

    try {
      if (req.method === "GET" && pathname === "/api/sessions") {
        const { results } = await env.DB.prepare(
          "SELECT session_id AS id, substr(content, 1, 40) AS title, MIN(id) AS first FROM messages WHERE owner_id = ? GROUP BY session_id ORDER BY first DESC LIMIT 30"
        ).bind(owner).all();
        return Response.json(results);
      }

      if (req.method === "GET" && pathname === "/api/messages") {
        const { results } = await env.DB.prepare(
          "SELECT role, content FROM messages WHERE owner_id = ? AND session_id = ? ORDER BY id"
        ).bind(owner, searchParams.get("session")).all();
        return Response.json(results);
      }

      if (req.method === "GET" && pathname.startsWith("/api/review/")) {
        const id = pathname.split("/")[3];
        const review = await env.DB.prepare(
          "SELECT status, current_step AS step FROM reviews WHERE id = ? AND owner_id = ?"
        ).bind(id, owner).first<{ status: string; step: string }>();
        if (!review) return Response.json({ error: "Not found" }, { status: 404 });
        return Response.json(review);
      }

      if (req.method === "POST" && (pathname === "/api/chat" || pathname === "/api/review")) {
        const rateLimit = await env.CHAT_LIMITER.limit({
          key: req.headers.get("cf-connecting-ip") ?? owner,
        });
        if (!rateLimit.success) {
          return Response.json({ error: "Too many requests. Try again in a minute." }, {
            status: 429,
            headers: { "retry-after": "60" },
          });
        }

        const { session, text } = (await req.json()) as { session?: string; text?: string };
        if (!session || !text?.trim() || text.length > 12000)
          return Response.json({ error: "Send 1 to 12,000 characters" }, { status: 400 });

        if (pathname === "/api/review") {
          const id = crypto.randomUUID();
          await env.DB.prepare(
            "INSERT INTO reviews (id, owner_id, session_id, status, current_step) VALUES (?, ?, ?, 'queued', 'queued')"
          ).bind(id, owner, session).run();
          try {
            await env.REVIEW.create({ id, params: { code: text, session, owner } });
          } catch (err) {
            await env.DB.prepare("DELETE FROM reviews WHERE id = ? AND owner_id = ?").bind(id, owner).run();
            throw err;
          }
          return Response.json({ id });
        }

        const { results } = await env.DB.prepare(
          "SELECT role, content FROM messages WHERE owner_id = ? AND session_id = ? ORDER BY id DESC LIMIT 10"
        ).bind(owner, session).all<Msg>();
        const history = results.reverse().map(m => ({ ...m, content: m.content.slice(0, 4000) }));
        return streamReply(env, session, owner, text, [
          { role: "system", content: "You are a concise programming assistant. Put code in fenced blocks." },
          ...history,
          { role: "user", content: text },
        ]);
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    } catch (err) {
      console.error(err);
      return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
    }
  },
};

function streamReply(env: Env, session: string, owner: string, text: string, messages: Msg[]) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const source = await env.AI.run(MODEL, { messages, max_tokens: 1500, stream: true });
        const reader = source.getReader();
        const decoder = new TextDecoder();
        let pending = "";
        let reply = "";

        const emitLine = (line: string) => {
          if (!line.startsWith("data:")) return;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") return;
          const chunk = JSON.parse(data) as { response?: string };
          if (chunk.response) {
            reply += chunk.response;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: chunk.response })}\n\n`));
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const lines = pending.split(/\r?\n/);
          pending = lines.pop() ?? "";
          for (const line of lines) emitLine(line);
        }
        pending += decoder.decode();
        if (pending) emitLine(pending);
        if (!reply) throw new Error("Empty model response");
        await saveReply(env, session, owner, text, reply);
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`));
        controller.close();
      } catch (err) {
        console.error(err);
        controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: "The reply failed. Please try again." })}\n\n`));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
    },
  });
}
