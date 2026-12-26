export interface Env { AI: Ai; DB: D1Database; REVIEW: Workflow; }
export type Msg = { role: "system" | "user" | "assistant"; content: string };

export async function ask(env: Env, messages: Msg[]): Promise<string> {
  const res = (await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
    messages, max_tokens: 1500,
  })) as { response?: string };
  if (!res.response) throw new Error("Empty model response");
  return res.response;
}

export async function save(env: Env, session: string, owner: string, role: Msg["role"], content: string) {
  await env.DB.prepare("INSERT INTO messages (session_id, owner_id, role, content) VALUES (?, ?, ?, ?)")
    .bind(session, owner, role, content).run();
}
