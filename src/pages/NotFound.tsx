import { Link } from 'react-router-dom';

export function NotFound() {
  return (
    <div className="page">
      <h1>Page not found</h1>
      <p className="muted">That page doesn't exist.</p>
      <Link to="/app" className="btn btn-primary">
        Go to dashboard
      </Link>
    </div>
  );
}

/** The home page is a separate static page (index.html), outside the app. */
export function GoHome() {
  window.location.replace(import.meta.env.BASE_URL);
  return null;
}
