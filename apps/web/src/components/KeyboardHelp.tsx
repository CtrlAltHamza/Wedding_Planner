import { useEffect, useState } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import { Button, Modal } from './ui';
const shortcuts = [
  ['1', 'Overview', ''],
  ['2', 'Events', 'events'],
  ['3', 'Guests', 'guests'],
  ['4', 'Expenses', 'expenses'],
  ['5', 'Event chat', 'chat'],
  ['6', 'Reminders', 'reminders'],
  ['7', 'Reports', 'reports'],
];
export function KeyboardHelp() {
  const [open, setOpen] = useState(false),
    navigate = useNavigate(),
    match = useMatch('/app/weddings/:weddingId/*'),
    id = match?.params.weddingId;
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest('input,textarea,select,[contenteditable="true"]') ||
        document.querySelector('dialog[open]')
      )
        return;
      if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setOpen(true);
      } else if (id && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
        const shortcut = shortcuts.find((item) => 'Digit' + item[0] === event.code);
        if (shortcut) {
          event.preventDefault();
          navigate('/app/weddings/' + id + (shortcut[2] ? '/' + shortcut[2] : ''));
        }
      }
    };
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [id, navigate]);
  return (
    <>
      <Button
        variant="ghost"
        className="shortcut-help"
        onClick={() => setOpen(true)}
        aria-keyshortcuts="?"
      >
        Keyboard shortcuts
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts">
        <p className="muted">
          Press ? outside a form to open this guide. Navigation shortcuts work inside a celebration.
        </p>
        <dl className="shortcut-list">
          {shortcuts.map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>{key}</kbd>
              </dd>
            </div>
          ))}
          <div>
            <dt>Send a chat message</dt>
            <dd>
              <kbd>Ctrl/⌘</kbd> + <kbd>Enter</kbd>
            </dd>
          </div>
          <div>
            <dt>Undo an expense cell edit</dt>
            <dd>
              <kbd>Ctrl/⌘</kbd> + <kbd>Z</kbd> in the sheet
            </dd>
          </div>
          <div>
            <dt>Close a dialog</dt>
            <dd>
              <kbd>Escape</kbd>
            </dd>
          </div>
        </dl>
      </Modal>
    </>
  );
}
