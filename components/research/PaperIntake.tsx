'use client';
import { useState } from 'react';
import { api } from '@/lib/client/api';
import { Button, Card, Field, inputClass, Notice } from '@/components/ui';
export function PaperIntake({
  projectId,
  onDone,
}: {
  projectId: string;
  onDone?: () => void;
}) {
  const [tab, setTab] = useState('pdf'),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [text, setText] = useState(''),
    [doi, setDoi] = useState('');
  async function execute(work: () => Promise<unknown>) {
    setBusy(true);
    setMessage('');
    try {
      const r = (await work()) as { added?: number; duplicates?: number };
      setMessage(
        r.added !== undefined
          ? `Imported ${r.added} papers; ${r.duplicates ?? 0} existing records merged.`
          : 'Paper added.',
      );
      onDone?.();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="my-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Add your evidence</h2>
        <div className="flex flex-wrap gap-1" aria-label="Paper input methods">
          {[
            ['pdf', 'PDFs'],
            ['doi', 'DOI'],
            ['bibtex', 'BibTeX'],
            ['ris', 'RIS'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-11 rounded-lg px-3 text-sm  ${tab === id ? 'bg-soft text-brand' : 'text-muted hover:bg-background'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'pdf' ? (
        <div className="mt-4">
          <Field label="Upload readable PDFs" id="pdf-upload">
            <input
              id="pdf-upload"
              type="file"
              accept="application/pdf,.pdf"
              multiple
              disabled={busy}
              className={inputClass}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                void execute(async () => {
                  for (const file of files) {
                    const form = new FormData();
                    form.set('file', file);
                    await api(`/api/projects/${projectId}/intake`, {
                      method: 'POST',
                      body: form,
                    });
                  }
                });
              }}
            />
          </Field>
          <p className="mt-2 text-xs text-muted">
            Private to this project. Up to 20 MB per file. Scanned PDFs need OCR
            before upload.
          </p>
        </div>
      ) : tab === 'doi' ? (
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void execute(() =>
              api(`/api/projects/${projectId}/papers`, {
                method: 'POST',
                json: { doi },
              }),
            );
          }}
        >
          <input
            aria-label="Paper DOI"
            value={doi}
            onChange={(e) => setDoi(e.target.value)}
            placeholder="10.1234/example"
            className={inputClass}
            required
          />
          <Button type="submit" loading={busy}>
            Add paper
          </Button>
        </form>
      ) : (
        <div className="mt-4 space-y-3">
          <input
            type="file"
            accept={tab === 'bibtex' ? '.bib' : '.ris'}
            aria-label="Bibliography file"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) setText(await file.text());
            }}
          />
          <textarea
            aria-label="Bibliography records"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Paste ${tab === 'bibtex' ? 'BibTeX' : 'RIS'} records here…`}
            className={inputClass}
          />
          <Button
            loading={busy}
            disabled={!text.trim()}
            onClick={() =>
              execute(() =>
                api(`/api/projects/${projectId}/intake`, {
                  method: 'POST',
                  json: { kind: 'bibliography', text, format: tab },
                }),
              )
            }
          >
            Import bibliography
          </Button>
        </div>
      )}
      {message && (
        <div role="status" className="mt-3 text-sm">
          <Notice>{message}</Notice>
        </div>
      )}
    </Card>
  );
}
