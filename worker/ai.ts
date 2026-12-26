export interface Env { AI: Ai; DB: D1Database; REVIEW: Workflow; CHAT_LIMITER: RateLimit; }
export type Msg = { role: "system" | "user" | "assistant"; content: string };

export async function ask(env: Env, messages: Msg[]): Promise<string> {
  const res = (await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    messages, max_tokens: 1500,
  })) as { response?: string };
  if (!res.response) throw new Error("Empty model response");
  return res.response;
}

export async function saveReply(env: Env, session: string, owner: string, prompt: string, reply: string) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO messages (session_id, owner_id, role, content) VALUES (?, ?, 'user', ?)")
      .bind(session, owner, prompt),
    env.DB.prepare("INSERT INTO messages (session_id, owner_id, role, content) VALUES (?, ?, 'assistant', ?)")
      .bind(session, owner, reply),
  ]);
}
