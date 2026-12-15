import { createRoot } from 'react-dom/client';
import { Clapperboard } from 'lucide-react';
import {
  PasteScript,
  PrompterTeleprompter,
  openStudio,
  usePrompterScripts,
  useRemoteKeys,
  useStudioConfigured,
} from './prompterSession';

// The floating prompter window. It is its own Chrome window (opened by the dock or a
// shortcut), so a window capture of the recorded page never includes it. Scripts are pasted or
// written here, or sent from a script studio configured in Settings.

function Prompter() {
  const studioConfigured = useStudioConfigured();
  const session = usePrompterScripts();
  const { ready, error, scripts, selected, studio, selectScript } = session;
  useRemoteKeys();

  if (!ready) return <main className="capture-loading">Loading scripts…</main>;

  if (!selected?.transcript.trim())
    return <PasteScript session={session} studioConfigured={studioConfigured} />;

  return (
    <main className="capture-prompter-popup yt-studio-shell">
      <header className="capture-prompter-popup-header">
        <Clapperboard className="capture-prompter-popup-mark" size={15} aria-hidden="true" />
        <select
          aria-label="Prompter script"
          value={selected.id}
          onChange={(event) => selectScript(event.target.value)}
        >
          {scripts.map((script) => (
            <option key={script.id} value={script.id}>
              {script.title}
            </option>
          ))}
        </select>
        {studioConfigured ? (
          <button type="button" onClick={openStudio}>
            Studio
          </button>
        ) : null}
      </header>
      {error ? (
        <p className="capture-error" role="alert">
          {error}
        </p>
      ) : null}
      {studio ? <PrompterTeleprompter session={session} onClose={() => window.close()} /> : null}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Prompter />);
