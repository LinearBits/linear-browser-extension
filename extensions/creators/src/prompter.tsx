import { createRoot } from 'react-dom/client';
import { PrompterSurface } from './PrompterSurface';
import { usePrompterScripts, useRemoteKeys } from './prompterSession';

// The floating prompter window. It is its own Chrome window (opened by the dock or a
// shortcut), so a window capture of the recorded page never includes it. Scripts and points are
// pasted or written here, or sent from a script studio configured in Settings.

function Prompter() {
  const session = usePrompterScripts();
  useRemoteKeys();
  return (
    <div className="capture-prompter-popup yt-studio-shell">
      {session.error && session.selected ? (
        <p className="capture-error" role="alert">
          {session.error}
        </p>
      ) : null}
      <PrompterSurface session={session} onClose={() => window.close()} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Prompter />);
