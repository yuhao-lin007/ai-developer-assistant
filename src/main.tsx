import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

type Message = { role: string; content: string };
type Session = { id: string; title: string };

// Anonymous browser ID so your history follows you. Not real auth.
const owner = localStorage.getItem("owner") ?? crypto.randomUUID();
localStorage.setItem("owner", owner);

async function api<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "x-owner-id": owner, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Request failed");
  return data;
}

function App() {
  const [session, setSession] = useState<string>(() => crypto.randomUUID());
  const [sessions, setSessions] = useState<Session[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const refresh = () => api<Session[]>("/api/sessions").then(setSessions);
  const load = (id: string) => api<Message[]>(`/api/messages?session=${id}`).then(setMessages);
  useEffect(() => { refresh().catch(e => setError(e.message)); }, []);

  function open(id: string) {
    setSession(id); setMessages([]); setError("");
    load(id).catch(e => setError(e.message));
  }

  async function send(mode: "chat" | "review") {
    if (!text.trim() || busy) return;
    setMessages(m => [...m, { role: "user", content: text }]);
    setText(""); setError("");
    setBusy(mode === "chat" ? "Thinking..." : "Reviewing: analyze, find issues, fix...");
    try {
      const res = await api<{ id?: string }>(`/api/${mode}`, { session, text });
      if (mode === "review") {
        let status = "";
        for (let i = 0; i < 90 && status !== "complete"; i++) {
          await new Promise(r => setTimeout(r, 2000));
          ({ status } = await api<{ status: string }>(`/api/review/${res.id}`));
          if (status === "errored" || status === "terminated") throw new Error("Review failed. Try again.");
        }
        if (status !== "complete") throw new Error("Still running. Reopen this chat in a minute.");
      }
      await load(session);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="app">
      <nav>
        <button disabled={!!busy} onClick={() => { setSession(crypto.randomUUID()); setMessages([]); }}>New chat</button>
        {sessions.map(s => (
          <button key={s.id} disabled={!!busy} aria-current={s.id === session} onClick={() => open(s.id)}>{s.title}</button>
        ))}
      </nav>
      <main>
        <h1>AI Developer Assistant</h1>
        <div className="log">
          {!messages.length && <p>Ask a question, or paste code and hit Review code.</p>}
          {messages.map((m, i) => <pre key={i} className={m.role}>{m.content}</pre>)}
          <p role="status">{busy || error}</p>
        </div>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={5} aria-label="Question or code" placeholder="Why is my useEffect running twice?" />
        <div>
          <button disabled={!!busy} onClick={() => send("chat")}>Ask</button>
          <button disabled={!!busy} onClick={() => send("review")}>Review code</button>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
