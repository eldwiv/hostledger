import { formatDate } from '../lib/dates';
import { amountPaid, balanceDue, daysOverdue, displayStatus, invoiceTotal, paymentMethodLabel, STATUS_LABEL, type DisplayStatus } from '../lib/invoices';
import { bookingNights } from '../lib/metrics';
import { formatMinor, formatMinorPlain, lineTotal } from '../lib/money';
import type { Db, Invoice } from '../lib/types';

/**
 * The on-screen invoice document (review step and issued invoices). Layout follows the owner's
 * reference: status banner, two info cards, line items, payment timeline and totals. It only shows
 * data the app already has; it does not add deposits or a check-in due date (not supported yet).
 * Display only: every action stays on the surrounding page.
 */
export function InvoiceDocument({ inv, db, today }: { inv: Invoice; db: Db; today: string }) {
  const cur = inv.currency;
  const money = (m: number) => formatMinor(m, cur);
  const total = invoiceTotal(inv);
  const paid = amountPaid(inv);
  const balance = balanceDue(inv);
  const status = displayStatus(inv, today);
  const property = inv.propertyId ? db.properties.find((p) => p.id === inv.propertyId) : undefined;
  const booking = inv.bookingId ? db.bookings.find((b) => b.id === inv.bookingId) : undefined;
  const nights = booking ? bookingNights(booking) : 0;
  const contact = [inv.customer.email, inv.customer.phone].filter((x) => x.trim());
  const issuerName = inv.issuer?.name || db.settings.invoice.businessName || db.settings.workspaceName;
  const issuerDetails = inv.issuer?.details ?? db.settings.invoice.businessDetails;

  return (
    <article className="card inv-doc" aria-label="Invoice document">
      <header className="inv-doc-head">
        <div>
          <p className="inv-issuer">{issuerName}</p>
          {issuerDetails && <p className="muted small pre">{issuerDetails}</p>}
        </div>
        <dl className="doc-meta">
          <div>
            <dt>Invoice</dt>
            <dd>{inv.number ?? 'Not issued yet'}</dd>
          </div>
          <div>
            <dt>Issue date</dt>
            <dd>{formatDate(inv.issueDate)}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>{formatDate(inv.dueDate)}</dd>
          </div>
        </dl>
      </header>

      <StatusBanner inv={inv} status={status} today={today} money={money} total={total} paid={paid} balance={balance} />

      <div className={`inv-cards${property || booking ? '' : ' inv-cards-single'}`}>
        <section className="inv-card" aria-labelledby="inv-card-customer">
          <h2 id="inv-card-customer" className="inv-bar">
            {inv.bookingId ? 'Guest' : 'Bill to'}
          </h2>
          <dl className="inv-fields">
            <div>
              <dt>Name</dt>
              <dd>{inv.customer.name || '-'}</dd>
            </div>
            {contact.length > 0 && (
              <div>
                <dt>Contact</dt>
                <dd>
                  {contact.map((c, i) => (
                    <span key={i} className="block">
                      {c}
                    </span>
                  ))}
                </dd>
              </div>
            )}
            {inv.customer.address.trim() && (
              <div>
                <dt>Address</dt>
                <dd className="pre">{inv.customer.address}</dd>
              </div>
            )}
          </dl>
        </section>
        {(property || booking) && (
          <section className="inv-card" aria-labelledby="inv-card-booking">
            <h2 id="inv-card-booking" className="inv-bar">
              {booking ? 'Booking' : 'Property'}
            </h2>
            <dl className="inv-fields">
              {property && (
                <div>
                  <dt>Property</dt>
                  <dd>{property.name}</dd>
                </div>
              )}
              {property?.location.trim() && (
                <div>
                  <dt>Location</dt>
                  <dd>{property.location}</dd>
                </div>
              )}
              {booking && (
                <div>
                  <dt>
                    Stay ({nights} night{nights === 1 ? '' : 's'})
                  </dt>
                  <dd>
                    {formatDate(booking.checkIn)} to {formatDate(booking.checkOut)}
                  </dd>
                </div>
              )}
            </dl>
            <p className="inv-note">For your records. Not printed on the PDF.</p>
          </section>
        )}
      </div>

      <div className="table-wrap">
        <table className="inv-lines">
          <caption className="sr-only">Line items, amounts in {cur}</caption>
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col" className="num">
                Qty
              </th>
              <th scope="col" className="num">
                Unit price ({cur})
              </th>
              <th scope="col" className="num">
                Amount ({cur})
              </th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l) => (
              <tr key={l.id}>
                <th scope="row" className="inv-desc">
                  {l.description || <span className="muted">No description</span>}
                </th>
                <td className="num">{l.quantity}</td>
                <td className="num">{l.unitPrice >= 0 ? formatMinorPlain(l.unitPrice, cur) : 'Invalid'}</td>
                <td className="num">{l.unitPrice >= 0 ? formatMinorPlain(lineTotal(l.quantity, l.unitPrice), cur) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="inv-bottom">
        <section aria-labelledby="inv-schedule-h">
          <h2 id="inv-schedule-h" className="inv-label-h">
            Payment schedule
          </h2>
          <ol className="inv-timeline">
            {inv.payments.map((p) => (
              <li key={p.id} className="done">
                <p className="inv-step-title">Payment received {money(p.amount)}</p>
                <p className="inv-step-caption">
                  {formatDate(p.date)} · {paymentMethodLabel(p.method)}
                  {p.reference && ` · ${p.reference}`} · <span className="nowrap">{p.receiptNumber}</span>
                </p>
              </li>
            ))}
            {inv.status !== 'void' && balance > 0 && (
              <li>
                <p className="inv-step-title">
                  {inv.payments.length ? 'Balance' : 'Amount due'} {money(balance)}
                </p>
                <p className="inv-step-caption">
                  {status === 'overdue' ? `Was due ${formatDate(inv.dueDate)}` : `Due ${formatDate(inv.dueDate)}`}
                  {inv.status === 'draft' && ', once issued'}
                </p>
              </li>
            )}
            {inv.status === 'void' && (
              <li>
                <p className="inv-step-title">Nothing due</p>
                <p className="inv-step-caption">This invoice is void.</p>
              </li>
            )}
          </ol>
        </section>

        <section className="inv-totals" aria-labelledby="inv-totals-h">
          <h2 id="inv-totals-h" className="sr-only">
            Totals
          </h2>
          <div className="inv-total-row inv-total-main">
            <span>Total</span>
            <span>{money(total)}</span>
          </div>
          <div className={`inv-total-row${balance > 0 && inv.status !== 'void' ? ' inv-rust' : ''}`}>
            <span>Paid so far</span>
            <StatusPill status={status} />
            <span>{money(paid)}</span>
          </div>
          <div className="inv-callout">
            <div>
              <p className="strong">Balance due</p>
              <p className="muted small">{inv.status === 'void' ? 'Void' : balance > 0 ? `Due ${formatDate(inv.dueDate)}` : 'Nothing left to pay'}</p>
            </div>
            <p className={`inv-callout-amount${balance > 0 ? '' : ' settled'}`}>{money(balance)}</p>
          </div>
        </section>
      </div>

      {inv.paymentInstructions.trim() && (
        <div>
          <h2 className="inv-label-h">How to pay</h2>
          <p className="pre">{inv.paymentInstructions}</p>
        </div>
      )}
      {inv.notes.trim() && (
        <div>
          <h2 className="inv-label-h">Notes</h2>
          <p className="pre">{inv.notes}</p>
        </div>
      )}
    </article>
  );
}

const PILL_TONE: Record<DisplayStatus, string> = {
  draft: 'muted',
  unpaid: 'gold',
  partial: 'gold',
  overdue: 'rust',
  paid: 'good',
  void: 'muted',
};

function StatusPill({ status }: { status: DisplayStatus }) {
  return <span className={`inv-pill inv-pill-${PILL_TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}

/** Wording comes from the invoice's real status and dates; nothing about deposits is implied. */
function StatusBanner({
  inv,
  status,
  today,
  money,
  total,
  paid,
  balance,
}: {
  inv: Invoice;
  status: DisplayStatus;
  today: string;
  money: (m: number) => string;
  total: number;
  paid: number;
  balance: number;
}) {
  const lastPayment = inv.payments.length ? inv.payments[inv.payments.length - 1] : null;
  const days = daysOverdue(inv, today);
  const content: Record<DisplayStatus, { title: string; sub: string; amount: number; amountLabel: string }> = {
    draft: { title: 'Draft, not yet issued', sub: 'Issue it to assign a number and lock the content.', amount: total, amountLabel: 'Total' },
    unpaid: { title: 'Payment due, not yet received', sub: `Due ${formatDate(inv.dueDate)}.`, amount: balance, amountLabel: 'Balance due' },
    partial: {
      title: 'Partly paid, balance outstanding',
      sub: `${money(paid)} received so far. Balance due ${formatDate(inv.dueDate)}.`,
      amount: balance,
      amountLabel: 'Balance due',
    },
    overdue: {
      title: `Overdue by ${days} day${days === 1 ? '' : 's'}`,
      sub: `Payment was due ${formatDate(inv.dueDate)}.`,
      amount: balance,
      amountLabel: 'Balance due',
    },
    paid: { title: 'Paid in full', sub: lastPayment ? `Last payment received ${formatDate(lastPayment.date)}.` : '', amount: total, amountLabel: 'Total paid' },
    void: { title: 'Void', sub: inv.voidReason ? `Reason: ${inv.voidReason}` : '', amount: total, amountLabel: 'Total' },
  };
  const c = content[status];
  return (
    <section className={`inv-banner inv-banner-${status}`} aria-label="Invoice status">
      <span className="inv-ring" aria-hidden="true" />
      <div className="inv-banner-text">
        <p className="inv-banner-title">{c.title}</p>
        {c.sub && <p className="inv-banner-sub">{c.sub}</p>}
      </div>
      <p className="inv-banner-amount">
        <span className="sr-only">{c.amountLabel}: </span>
        {money(c.amount)}
      </p>
    </section>
  );
}
