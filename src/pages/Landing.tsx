import { Link } from 'react-router-dom';
import { Wordmark } from '../components/AppShell';

/** Public landing page. Copy is limited to what the product actually does; no testimonials, pricing or customer counts. */
export function Landing() {
  return (
    <div className="landing">
      <a href="#landing-main" className="skip-link">
        Skip to content
      </a>
      <header className="landing-head">
        <Wordmark />
        <nav aria-label="Landing">
          <Link to="/app" className="btn btn-primary">
            Open the app
          </Link>
        </nav>
      </header>
      <main id="landing-main">
        <section className="hero">
          <p className="eyebrow">For short-term rental owners</p>
          <h1>Know what each rental actually earns.</h1>
          <p className="lead">
            Track bookings, recurring and one-off expenses, and see an estimated monthly profit and estimated tax figure for every property.
          </p>
          <div className="row-gap">
            <Link to="/app" className="btn btn-primary btn-lg">
              Open the app
            </Link>
            <Link to="/app/settings" className="btn btn-lg">
              Settings
            </Link>
          </div>
        </section>
        <section className="features" aria-labelledby="features-h">
          <h2 id="features-h" className="sr-only">
            What it does
          </h2>
          <article className="card">
            <h3>Bookings</h3>
            <p className="muted">
              Record stays from Airbnb, Booking.com or direct guests, and import iCal calendar files for review. Direct Airbnb and Booking.com sync is not
              connected yet.
            </p>
          </article>
          <article className="card">
            <h3>Expenses</h3>
            <p className="muted">Log one-off charges and set up recurring ones like rent, service charges and internet. Track what's paid and what's overdue.</p>
          </article>
          <article className="card">
            <h3>Profit & tax estimates</h3>
            <p className="muted">
              See revenue, occupancy, daily rate, RevPAR and net profit per property, with an estimated tax figure from a rate you set. Estimates, not tax
              advice.
            </p>
          </article>
        </section>
        <section className="pricing card" aria-labelledby="pricing-h">
          <h2 id="pricing-h">Pricing</h2>
          <p className="price">
            <strong>KES 500</strong> <span className="muted">per month</span>
          </p>
          <p>Free for one week, then one flat monthly fee.</p>
        </section>
        <p className="muted small landing-note">Your data stays in this browser. There are no accounts yet.</p>
      </main>
    </div>
  );
}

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
