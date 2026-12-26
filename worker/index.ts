import { ask, save, Env, Msg } from "./ai";
export { CodeReview } from "./workflow";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname, searchParams } = new URL(req.url);
    const owner = req.headers.get("x-owner-id");
    if (!owner) return Response.json({ error: "Missing owner" }, { status: 400 });

    try {
      if (req.method === "GET" && pathname === "/api/sessions") {
        // SQLite returns the content from the MIN(id) row, so the title is the first message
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
        const instance = await env.REVIEW.get(pathname.split("/")[3]);
        const { status } = await instance.status();
        return Response.json({ status });
      }

      if (req.method === "POST" && (pathname === "/api/chat" || pathname === "/api/review")) {
        const { session, text } = (await req.json()) as { session?: string; text?: string };
        if (!session || !text?.trim() || text.length > 12000)
          return Response.json({ error: "Send 1 to 12,000 characters" }, { status: 400 });

        await save(env, session, owner, "user", text);

        if (pathname === "/api/review") {
          const instance = await env.REVIEW.create({ params: { code: text, session, owner } });
          return Response.json({ id: instance.id });
        }

        // Memory: replay recent turns, trimmed to fit the model's context window
        const { results } = await env.DB.prepare(
          "SELECT role, content FROM messages WHERE owner_id = ? AND session_id = ? ORDER BY id DESC LIMIT 10"
        ).bind(owner, session).all<Msg>();
        const history = results.reverse().map((m, i) =>
          i === results.length - 1 ? m : { ...m, content: m.content.slice(0, 4000) });

        const reply = await ask(env, [
          { role: "system", content: "You are a concise programming assistant. Put code in fenced blocks." },
          ...history,
        ]);
        await save(env, session, owner, "assistant", reply);
        return Response.json({ reply });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    } catch (err) {
      console.error(err);
      return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
    }
  },
};
