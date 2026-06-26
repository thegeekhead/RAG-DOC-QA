'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DocumentsPanel } from '@/components/DocumentsPanel';

interface Source {
  source: string;
  page: string | number;
  content: string;
}

interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  createdAt: number;
}

interface Session {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export default function Home() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);

  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [k, setK] = useState(4);
  const [useMmr, setUseMmr] = useState(false);
  const [provider, setProvider] = useState<'anthropic' | 'openai'>('anthropic');

  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void refreshSessions();
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    void fetch(`/api/chat/sessions/${activeId}`)
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.messages)) setMessages(data.messages);
      })
      .catch(() => setError('Failed to load session'));
  }, [activeId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, streaming]);

  async function refreshSessions() {
    const data = await fetch('/api/chat/sessions').then((r) => r.json());
    setSessions(data.sessions ?? []);
    return (data.sessions ?? []) as Session[];
  }

  async function newSession() {
    const data = await fetch('/api/chat/sessions', { method: 'POST' }).then((r) => r.json());
    await refreshSessions();
    setActiveId(data.session.id);
  }

  async function deleteSession(id: string) {
    await fetch(`/api/chat/sessions/${id}`, { method: 'DELETE' });
    const remaining = await refreshSessions();
    if (activeId === id) setActiveId(remaining[0]?.id ?? null);
  }

  const sendMessage = useCallback(async () => {
    const question = input.trim();
    if (!question || streaming) return;

    // Ensure a session exists
    let sid = activeId;
    if (!sid) {
      const data = await fetch('/api/chat/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: question.slice(0, 60) }),
      }).then((r) => r.json());
      sid = data.session.id;
      setActiveId(sid);
      await refreshSessions();
    }

    // Optimistic UI: append user msg + empty assistant placeholder
    const userMsg: Message = {
      id: `temp-user-${Date.now()}`,
      sessionId: sid!,
      role: 'user',
      content: question,
      createdAt: Date.now(),
    };
    const assistantMsg: Message = {
      id: `temp-assistant-${Date.now()}`,
      sessionId: sid!,
      role: 'assistant',
      content: '',
      createdAt: Date.now() + 1,
    };
    setMessages((m) => [...m, userMsg, assistantMsg]);
    setInput('');
    setStreaming(true);
    setError(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, question, k, useMmr, provider }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error ?? `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const dataLine = rawEvent.split('\n').find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          let evt: { type: string; [key: string]: unknown };
          try {
            evt = JSON.parse(dataLine.slice(6));
          } catch {
            continue;
          }

          if (evt.type === 'sources') {
            const sources = evt.sources as Source[];
            setMessages((curr) => {
              const copy = [...curr];
              const last = copy[copy.length - 1];
              if (last?.role === 'assistant') {
                copy[copy.length - 1] = { ...last, sources };
              }
              return copy;
            });
          } else if (evt.type === 'token') {
            const text = evt.text as string;
            setMessages((curr) => {
              const copy = [...curr];
              const last = copy[copy.length - 1];
              if (last?.role === 'assistant') {
                copy[copy.length - 1] = { ...last, content: last.content + text };
              }
              return copy;
            });
          } else if (evt.type === 'done') {
            void refreshSessions();
          } else if (evt.type === 'error') {
            throw new Error(evt.error as string);
          }
        }
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setError((err as Error).message);
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }, [input, activeId, streaming, k, useMmr, provider]);

  function stop() {
    abortRef.current?.abort();
    setStreaming(false);
  }

  return (
    <div className="flex h-screen">
      <aside className="flex w-72 flex-col border-r border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 p-4">
          <h1 className="text-lg font-semibold tracking-tight">📚 RAG Doc Q&A</h1>
          <button
            onClick={newSession}
            className="mt-3 w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            + New chat
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2">
          {sessions.length === 0 ? (
            <p className="px-2 py-4 text-xs text-neutral-500">No chats yet.</p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className={`group flex items-center gap-1 rounded-md ${
                  activeId === s.id ? 'bg-neutral-100' : 'hover:bg-neutral-50'
                }`}
              >
                <button
                  onClick={() => setActiveId(s.id)}
                  className="flex-1 truncate px-3 py-2 text-left text-sm text-neutral-800"
                  title={s.title}
                >
                  {s.title}
                </button>
                <button
                  onClick={() => deleteSession(s.id)}
                  className="invisible mr-1 rounded p-1 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 group-hover:visible"
                  title="Delete chat"
                >
                  ×
                </button>
              </div>
            ))
          )}
        </nav>

        <div className="max-h-[55%] overflow-y-auto">
          <DocumentsPanel />

          <div className="border-t border-neutral-200 p-3 text-xs">
            <p className="mb-2 font-semibold text-neutral-600">Settings</p>
            <label className="mb-2 block">
              <span className="text-neutral-600">LLM</span>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as 'anthropic' | 'openai')}
                className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-xs"
              >
                <option value="anthropic">Claude</option>
                <option value="openai">GPT-4</option>
              </select>
            </label>
            <label className="mb-2 block">
              <span className="text-neutral-600">
                Retrieve k = <span className="font-mono">{k}</span>
              </span>
              <input
                type="range"
                min={1}
                max={10}
                value={k}
                onChange={(e) => setK(Number(e.target.value))}
                className="mt-1 w-full"
              />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={useMmr} onChange={(e) => setUseMmr(e.target.checked)} />
              <span className="text-neutral-600">MMR diversity</span>
            </label>
          </div>
        </div>
      </aside>

      <main className="flex flex-1 flex-col bg-neutral-50">
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 py-8">
          <div className="mx-auto max-w-3xl space-y-6">
            {messages.length === 0 && !streaming && (
              <div className="rounded-lg border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500">
                Ask a question about your indexed PDFs.
              </div>
            )}
            {messages.map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
          </div>
        </div>

        <div className="border-t border-neutral-200 bg-white px-6 py-4">
          <div className="mx-auto max-w-3xl">
            {error && (
              <div className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {error}
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage();
                  }
                }}
                rows={2}
                placeholder="Ask about your documents... (Enter to send, Shift+Enter for newline)"
                className="flex-1 resize-none rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-500 focus:outline-none focus:ring-1 focus:ring-neutral-500"
                disabled={streaming}
              />
              {streaming ? (
                <button
                  onClick={stop}
                  className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium hover:bg-neutral-100"
                >
                  Stop
                </button>
              ) : (
                <button
                  onClick={() => void sendMessage()}
                  disabled={!input.trim()}
                  className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Send
                </button>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

function MessageBubble({ message }: { message: Message }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-neutral-900 px-4 py-2 text-sm text-white">
          {message.content}
        </div>
      </div>
    );
  }
  return (
    <div className="flex">
      <div className="max-w-[85%] rounded-2xl rounded-bl-sm bg-white px-4 py-3 text-sm text-neutral-900 shadow-sm ring-1 ring-neutral-200">
        {message.content ? (
          <p className="whitespace-pre-wrap">{message.content}</p>
        ) : (
          <p className="text-neutral-400">
            <span className="inline-block animate-pulse">●●●</span>
          </p>
        )}
        {message.sources && message.sources.length > 0 && (
          <details className="mt-3 rounded-md bg-neutral-50 p-2">
            <summary className="cursor-pointer text-xs font-medium text-neutral-600">
              Sources ({message.sources.length})
            </summary>
            <div className="mt-2 space-y-2">
              {message.sources.map((s, i) => (
                <div key={i} className="rounded border border-neutral-200 bg-white p-2">
                  <p className="text-[11px] font-medium text-neutral-500">
                    {s.source} — page {s.page}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-neutral-700">
                    {s.content.slice(0, 400)}
                    {s.content.length > 400 && '…'}
                  </p>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
