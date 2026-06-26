'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface DocumentsState {
  pdfs: string[];
  indexReady: boolean;
}

interface ReindexProgress {
  stage: 'loading' | 'chunking' | 'embedding' | 'done' | 'error';
  message: string;
}

interface UploadError {
  filename: string;
  reason: string;
}

interface Props {
  onIndexChanged?: () => void;
}

export function DocumentsPanel({ onIndexChanged }: Props) {
  const [state, setState] = useState<DocumentsState>({ pdfs: [], indexReady: false });
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<UploadError[]>([]);
  const [progress, setProgress] = useState<ReindexProgress | null>(null);
  const [indexStale, setIndexStale] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const data = (await fetch('/api/documents').then((r) => r.json())) as DocumentsState;
    setState(data);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // --- Reindex ------------------------------------------------------------
  const reindex = useCallback(async () => {
    setProgress({ stage: 'loading', message: 'Starting...' });
    try {
      const res = await fetch('/api/documents/reindex', { method: 'POST' });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const raw of events) {
          const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          try {
            const evt = JSON.parse(dataLine.slice(6)) as ReindexProgress;
            setProgress(evt);
            if (evt.stage === 'error') throw new Error(evt.message);
          } catch (parseErr) {
            console.error('Bad SSE payload', parseErr);
          }
        }
      }
      setIndexStale(false);
      await refresh();
      onIndexChanged?.();
      // Clear the progress banner after a moment so it doesn't stick around
      setTimeout(() => setProgress(null), 2500);
    } catch (err) {
      setProgress({
        stage: 'error',
        message: err instanceof Error ? err.message : 'Reindex failed',
      });
    }
  }, [refresh, onIndexChanged]);

  // --- Upload -------------------------------------------------------------
  const upload = useCallback(
    async (files: FileList | File[]) => {
      const pdfs = Array.from(files).filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
      );
      if (pdfs.length === 0) {
        setUploadErrors([{ filename: '(no PDFs)', reason: 'Only .pdf files are accepted' }]);
        return;
      }

      const formData = new FormData();
      pdfs.forEach((f) => formData.append('files', f));

      setUploading(true);
      setUploadErrors([]);
      try {
        const res = await fetch('/api/documents', { method: 'POST', body: formData });
        const data = (await res.json()) as {
          saved: string[];
          errors: UploadError[];
          indexStale: boolean;
        };
        if (data.errors?.length) setUploadErrors(data.errors);
        await refresh();
        if (data.saved.length > 0) {
          setIndexStale(true);
          // Kick off reindex automatically — drag, drop, ready.
          void reindex();
        }
      } catch (err) {
        setUploadErrors([
          { filename: '(upload)', reason: err instanceof Error ? err.message : 'Upload failed' },
        ]);
      } finally {
        setUploading(false);
      }
    },
    [refresh, reindex],
  );

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) void upload(e.dataTransfer.files);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void upload(e.target.files);
    e.target.value = ''; // reset so re-uploading the same file fires onChange
  };

  const removeFile = async (name: string) => {
    await fetch(`/api/documents/${encodeURIComponent(name)}`, { method: 'DELETE' });
    setIndexStale(true);
    await refresh();
  };

  const reindexInFlight = progress !== null && progress.stage !== 'done' && progress.stage !== 'error';

  return (
    <div className="border-t border-neutral-200 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-semibold text-neutral-600">Documents</p>
        {state.pdfs.length > 0 && (
          <button
            onClick={() => void reindex()}
            disabled={reindexInFlight}
            className="text-[11px] text-neutral-500 hover:text-neutral-900 disabled:opacity-50"
            title="Rebuild the vector index"
          >
            {reindexInFlight ? 'Indexing...' : 'Reindex'}
          </button>
        )}
      </div>

      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`mb-2 cursor-pointer rounded-md border-2 border-dashed px-3 py-4 text-center text-[11px] transition-colors ${
          dragOver
            ? 'border-neutral-900 bg-neutral-100 text-neutral-900'
            : 'border-neutral-300 text-neutral-500 hover:border-neutral-400 hover:bg-neutral-50'
        }`}
      >
        {uploading ? (
          <span>Uploading...</span>
        ) : (
          <>
            <span className="block font-medium">Drop PDFs here</span>
            <span className="text-neutral-400">or click to choose</span>
          </>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          onChange={handleFileSelect}
          className="hidden"
        />
      </div>

      {/* Upload errors */}
      {uploadErrors.length > 0 && (
        <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
          {uploadErrors.map((e, i) => (
            <p key={i}>
              <strong>{e.filename}:</strong> {e.reason}
            </p>
          ))}
        </div>
      )}

      {/* Reindex progress */}
      {progress && (
        <div
          className={`mb-2 rounded p-2 text-[11px] ${
            progress.stage === 'error'
              ? 'border border-red-200 bg-red-50 text-red-800'
              : progress.stage === 'done'
                ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border border-blue-200 bg-blue-50 text-blue-800'
          }`}
        >
          <p className="font-medium capitalize">{progress.stage}</p>
          <p className="text-neutral-700">{progress.message}</p>
        </div>
      )}

      {/* Stale-index nudge — shown if files changed but reindex hasn't happened */}
      {indexStale && !reindexInFlight && (
        <button
          onClick={() => void reindex()}
          className="mb-2 w-full rounded-md bg-amber-100 px-2 py-1.5 text-[11px] text-amber-900 hover:bg-amber-200"
        >
          ⚠ Index is stale — click to rebuild
        </button>
      )}

      {/* File list */}
      {state.pdfs.length === 0 ? (
        <p className="text-[11px] text-neutral-400">No PDFs yet.</p>
      ) : (
        <ul className="space-y-1">
          {state.pdfs.map((name) => (
            <li
              key={name}
              className="group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-neutral-100"
            >
              <span className="flex-1 truncate text-[11px] text-neutral-700" title={name}>
                {name}
              </span>
              <button
                onClick={() => void removeFile(name)}
                className="invisible rounded p-0.5 text-neutral-400 hover:bg-neutral-200 hover:text-red-700 group-hover:visible"
                title="Remove"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
