import { Children, isValidElement, ReactElement, ReactNode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import ReactMarkdown, { Components } from "react-markdown";
import "./style.css";

type Message = { role: string; content: string };
type Session = { id: string; title: string };
type ReviewStatus = { status: string; step: string };
type CodeProps = { className?: string; children?: ReactNode };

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

function CodeBlock({ code, className }: { code: string; className?: string }) {
  const [copyStatus, setCopyStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus("Copied");
      window.setTimeout(() => setCopyStatus(""), 1500);
    } catch {
      setCopyStatus("Copy failed");
      window.setTimeout(() => setCopyStatus(""), 1500);
    }
  }

  return (
    <div className="code-block">
      <div className="code-toolbar">
        <span>{className?.replace("language-", "") ?? ""}</span>
        <button onClick={copy} aria-label="Copy code">{copyStatus || "Copy"}</button>
      </div>
      <pre><code className={className}>{code}</code></pre>
    </div>
  );
}

const markdownComponents: Components = {
  pre({ children }) {
    const node = Children.toArray(children)[0];
    if (isValidElement<CodeProps>(node) && node.type === "code") {
      return <CodeBlock className={node.props.className} code={String(node.props.children ?? "").replace(/\n$/, "")} />;
    }
    return <pre>{children}</pre>;
  },
};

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
    const submitted = text;
    setMessages(m => [...m, { role: "user", content: submitted }, ...(mode === "chat" ? [{ role: "assistant", content: "" }] : [])]);
    setText(""); setError("");
    setBusy(mode === "chat" ? "Thinking..." : "Review queued...");
    try {
      if (mode === "chat") {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "x-owner-id": owner, "content-type": "application/json" },
          body: JSON.stringify({ session, text: submitted }),
        });
        if (!res.ok) {
          const data = await res.json() as { error?: string };
          throw new Error(data.error ?? "Request failed");
        }
        if (!res.body) throw new Error("Streaming is unavailable in this browser.");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffered = "";
        let streamed = "";
        let completed = false;

        const consumeEvent = (event: string) => {
          let eventName = "message";
          const data: string[] = [];
          for (const line of event.split(/\r?\n/)) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            if (line.startsWith("data:")) data.push(line.slice(5).trim());
          }
          if (!data.length) return;
          const payload = JSON.parse(data.join("\n")) as { text?: string; done?: boolean; error?: string };
          if (eventName === "error") throw new Error(payload.error ?? "The reply failed. Please try again.");
          if (payload.text) {
            streamed += payload.text;
            setMessages(current => current.map((message, index) =>
              index === current.length - 1 ? { ...message, content: streamed } : message));
          }
          if (payload.done) completed = true;
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffered += decoder.decode(value, { stream: true });
          const events = buffered.split(/\r?\n\r?\n/);
          buffered = events.pop() ?? "";
          for (const event of events) consumeEvent(event);
        }
        buffered += decoder.decode();
        if (buffered.trim()) consumeEvent(buffered);
        if (!completed) throw new Error("The reply ended unexpectedly. Please try again.");
      } else {
        const res = await api<{ id: string }>("/api/review", { session, text: submitted });
        let status = "";
        for (let i = 0; i < 90 && status !== "complete"; i++) {
          await new Promise(r => setTimeout(r, 2000));
          const progress = await api<ReviewStatus>(`/api/review/${res.id}`);
          status = progress.status;
          setBusy(status === "complete" ? "" : `Reviewing: ${progress.step}...`);
          if (status === "errored" || status === "terminated") throw new Error("Review failed. Try again.");
        }
        if (status !== "complete") throw new Error("Still running. Reopen this chat in a minute.");
      }
      await load(session);
      await refresh();
    } catch (e) {
      setMessages(current => current.slice(0, mode === "chat" ? -2 : -1));
      setText(submitted);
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
          {messages.map((m, i) => (
            <div key={i} className={`message ${m.role}`}>
              <ReactMarkdown components={markdownComponents}>{m.content}</ReactMarkdown>
            </div>
          ))}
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
