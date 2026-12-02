import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAccount } from '../auth/AuthGate';
import { useData } from '../data/DataContext';

/** Menu button pattern: Enter/Space/ArrowDown opens, arrows move, Escape closes and returns focus. */
export function AccountMenu() {
  const { db, hasDemo, loadDemo, clearDemo } = useData();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const id = useId();
  const navigate = useNavigate();
  const account = useAccount();

  const name = db?.settings.userName || account?.name || (account ? 'Your account' : 'Local user');
  const email = account ? account.email : db?.settings.userEmail || 'No email set';
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const items: { label: string; run: () => void }[] = [
    { label: 'Profile & settings', run: () => navigate('/app/settings') },
    hasDemo ? { label: 'Clear demo data', run: clearDemo } : { label: 'Load demo data', run: loadDemo },
    { label: 'HostLedger home page', run: () => window.location.assign(import.meta.env.BASE_URL) },
    ...(account ? [{ label: 'Sign out', run: () => void account.signOut() }] : []),
  ];

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const close = (focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };

  return (
    <div className="account">
      <button
        ref={btn}
        type="button"
        className="account-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="avatar" aria-hidden="true">
          {initials || 'LU'}
        </span>
        <span className="account-text">
          <span className="account-name">{name}</span>
          <span className="account-email">{email}</span>
        </span>
        <span className="sr-only">Account menu</span>
      </button>
      {open && (
        <ul
          ref={menu}
          id={id}
          role="menu"
          aria-label="Account"
          className="menu"
          onKeyDown={(e) => {
            const els = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
            const i = els.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              els[(i + 1) % els.length]?.focus();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              els[(i - 1 + els.length) % els.length]?.focus();
            } else if (e.key === 'Home') {
              e.preventDefault();
              els[0]?.focus();
            } else if (e.key === 'End') {
              e.preventDefault();
              els[els.length - 1]?.focus();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              close();
            } else if (e.key === 'Tab') {
              close(false);
            }
          }}
        >
          {items.map((it) => (
            <li key={it.label} role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  close();
                  it.run();
                }}
              >
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
