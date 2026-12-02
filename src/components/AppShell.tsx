import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useData } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { CURRENCIES } from '../lib/format';
import { isOverdue } from '../lib/invoices';
import { AccountMenu } from './AccountMenu';
import { InfoTip } from './InfoTip';
import { Field, Modal } from './Modal';
import { ErrorState, LoadingBlock } from './States';
import { useEffectiveTheme } from './theme';

type NavItem = { to: string; label: string; end?: boolean; badge?: 'synced' | 'overdue' };
/** Each group has a section colour (dot, heading and active-link bar), see --sec-* in styles.css. */
const NAV: { heading: string; section: 'overview' | 'rentals' | 'finances'; items: NavItem[] }[] = [
  {
    heading: 'Overview',
    section: 'overview',
    items: [
      { to: '/app', label: 'Dashboard', end: true },
      { to: '/app/insights', label: 'Insights' },
    ],
  },
  {
    heading: 'Rentals',
    section: 'rentals',
    items: [
      { to: '/app/properties', label: 'Properties' },
      { to: '/app/bookings', label: 'Bookings' },
      { to: '/app/synced', label: 'Synced bookings', badge: 'synced' },
      { to: '/app/cleaners', label: 'Cleaners' },
    ],
  },
  {
    heading: 'Finances',
    section: 'finances',
    items: [
      { to: '/app/invoices', label: 'Invoices', badge: 'overdue' },
      { to: '/app/charges', label: 'Charges' },
      { to: '/app/recurring', label: 'Recurring charges' },
      { to: '/app/taxes', label: 'Taxes' },
    ],
  },
];

export function Wordmark() {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill="var(--logo-bg, var(--accent))" />
        <path d="M8 17l8-7 8 7v8H8z" fill="var(--logo-fg, var(--on-accent))" />
      </svg>
      <span>HostLedger</span>
    </span>
  );
}

function Sidebar({ onNavigate, onFeedback }: { onNavigate: () => void; onFeedback: () => void }) {
  const { db } = useData();
  const pending = db?.synced.filter((s) => s.state === 'pending').length ?? 0;
  const { today } = useData();
  const overdue = db?.invoices.filter((i) => isOverdue(i, today)).length ?? 0;
  return (
    <>
      <div className="sidebar-top">
        <Link to="/app" className="brand-link" onClick={onNavigate}>
          <Wordmark />
        </Link>
        <p className="workspace" title="Workspace">
          {db?.settings.workspaceName || 'My workspace'}
        </p>
        <Link to="/app/bookings?new=1" className="btn side-add" onClick={onNavigate}>
          <span aria-hidden="true">+</span> Add booking
        </Link>
      </div>
      <nav aria-label="Main" className="side-nav">
        {NAV.map((g) => (
          <div key={g.section} className={`nav-group sec-${g.section}`}>
            <h2 className="nav-heading">
              <span className="nav-dot" aria-hidden="true" />
              {g.heading}
            </h2>
            <ul>
              {g.items.map((it) => (
                <li key={it.to}>
                  <NavLink to={it.to} end={it.end} className="nav-link" onClick={onNavigate}>
                    <span>{it.label}</span>
                    {it.badge === 'overdue' && overdue > 0 && (
                      <span className="nav-badge bad">
                        {overdue}
                        <span className="sr-only"> overdue</span>
                      </span>
                    )}
                    {it.badge === 'synced' && (
                      <span className="nav-badge" title={pending > 0 ? undefined : 'Nothing awaiting review'}>
                        {pending}
                        <span className="sr-only"> awaiting review</span>
                      </span>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <ul className="nav-bottom">
          <li>
            <NavLink to="/app/settings" className="nav-link nav-settings" onClick={onNavigate}>
              Settings
            </NavLink>
          </li>
        </ul>
      </nav>
      <div className="sidebar-bottom">
        <button type="button" className="btn btn-ghost btn-block" onClick={onFeedback}>
          Send feedback
        </button>
        <AccountMenu />
      </div>
    </>
  );
}

function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { update } = useData();
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  return (
    <Modal
      title="Send feedback"
      open={open}
      onClose={() => {
        onClose();
        setSent(false);
      }}
    >
      {sent ? (
        <>
          <p role="status">Thanks. Your note is saved in this browser.</p>
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={() => { onClose(); setSent(false); }}>
              Close
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            update((d) => ({ ...d, feedback: [...d.feedback, { at: new Date().toISOString(), text: text.trim() }] }));
            setText('');
            setSent(true);
          }}
        >
          <p className="muted">No feedback service is connected yet, so notes are stored locally in this browser only.</p>
          <Field label="What's on your mind?" htmlFor="fb-text">
            <textarea id="fb-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} required />
          </Field>
          <div className="form-actions">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save note
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Topbar({ onMenu, menuOpen }: { onMenu: () => void; menuOpen: boolean }) {
  const { db, today, updateSettings } = useData();
  const theme = useEffectiveTheme(db?.settings.theme ?? 'system');
  const isDark = theme === 'dark';
  return (
    <header className="topbar">
      <button
        type="button"
        className="icon-btn menu-toggle"
        aria-label="Open navigation"
        aria-expanded={menuOpen}
        aria-controls="sidebar"
        onClick={onMenu}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      <p className="topbar-date">
        <span className="sr-only">Today is </span>
        <time dateTime={today}>{formatDate(today)}</time>
      </p>
      <div className="topbar-right">
        <span className="fx-indicator">
          <span className="dot" aria-hidden="true" />
          <span className="fx-text">Exchange rates: not connected</span>
          <InfoTip label="exchange rates">
            No currency-conversion source is connected, so amounts are never converted. Every amount is shown in the
            workspace currency you pick here.
          </InfoTip>
        </span>
        <label className="sr-only" htmlFor="currency-select">
          Display currency
        </label>
        <select
          id="currency-select"
          className="select select-sm"
          value={db?.settings.currency ?? 'KES'}
          disabled={!db}
          onChange={(e) => updateSettings({ currency: e.target.value })}
        >
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="icon-btn"
          aria-pressed={isDark}
          aria-label="Dark theme"
          title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          disabled={!db}
          onClick={() => updateSettings({ theme: isDark ? 'light' : 'dark' })}
        >
          {isDark ? (
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
              <path d="M15.5 12.5A6.5 6.5 0 017.5 4.5a6.5 6.5 0 108 8z" fill="currentColor" />
            </svg>
          ) : (
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
              <circle cx="10" cy="10" r="3.6" fill="currentColor" />
              <path d="M10 1.5v2.2M10 16.3v2.2M1.5 10h2.2M16.3 10h2.2M4 4l1.5 1.5M14.5 14.5L16 16M4 16l1.5-1.5M14.5 5.5L16 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          )}
        </button>
      </div>
    </header>
  );
}

export function AppShell() {
  const { status, error, retry, saveError, hasDemo, clearDemo } = useData();
  const [menuOpen, setMenuOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => setMenuOpen(false), [location.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.querySelector<HTMLElement>('#sidebar .nav-link')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside id="sidebar" className={`sidebar${menuOpen ? ' open' : ''}`} aria-label="Sidebar">
        <Sidebar onNavigate={() => setMenuOpen(false)} onFeedback={() => setFeedbackOpen(true)} />
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />}
      <div className="shell-main">
        <Topbar onMenu={() => setMenuOpen((o) => !o)} menuOpen={menuOpen} />
        <main id="main" ref={mainRef} tabIndex={-1}>
          {saveError && (
            <div className="banner banner-bad" role="alert">
              {saveError}
            </div>
          )}
          {status === 'ready' && hasDemo && (
            <div className="banner banner-demo" role="note">
              <span>
                <strong>Demo data is loaded.</strong> Records marked “Demo” are samples, not synced from any channel.
              </span>
              <button type="button" className="btn btn-sm" onClick={clearDemo}>
                Clear demo data
              </button>
            </div>
          )}
          {status === 'loading' && (
            <div className="page">
              <LoadingBlock label="Loading your workspace" rows={2} />
              <div className="kpi-grid" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="card skeleton-card" />
                ))}
              </div>
            </div>
          )}
          {status === 'error' && (
            <div className="page">
              <ErrorState message={error ?? 'Unknown error'} onRetry={retry} />
            </div>
          )}
          {status === 'ready' && <Outlet />}
        </main>
      </div>
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </div>
  );
}
