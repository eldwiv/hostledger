import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { canSharePdf, downloadBytes, sharePdf } from '../components/download';
import { DeliveryBadge, InvoiceStatusBadge } from '../components/InvoiceBits';
import { Field, Modal } from '../components/Modal';
import { PageHeader, Panel } from '../components/Panels';
import { EmptyState } from '../components/States';
import { useData, useReadyDb } from '../data/DataContext';
import { formatDate } from '../lib/dates';
import { newId } from '../lib/format';
import { renderInvoicePdf, renderReceiptPdf, balanceAfter } from '../lib/invoicePdf';
import {
  amountPaid,
  balanceDue,
  changeDueDate,
  invoiceTotal,
  issueInvoice,
  markDeliveryFailed,
  markSent,
  paymentMethodLabel,
  recordPayment,
  removePayment,
  shareMessage,
  validateForIssue,
  voidInvoice,
  whatsappNumber,
  type Result,
} from '../lib/invoices';
import { PAYMENT_METHOD_LABEL } from '../lib/labels';
import { formatMinor, lineTotal, minorToInput, parseMoney } from '../lib/money';
import type { Db, DeliveryChannel, Invoice, InvoicePayment } from '../lib/types';
import { TableWrap } from '../components/TableWrap';

type Dialog = null | 'issue' | 'send' | 'payment' | 'void' | 'failed' | 'due' | { remove: InvoicePayment };

const fileName = (inv: Invoice) => `${inv.number ?? 'draft-invoice'}.pdf`;

export function InvoiceDetail() {
  const db = useReadyDb();
  const { today, update } = useData();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inv = db.invoices.find((i) => i.id === id);

  if (!inv) {
    return (
      <div className="page">
        <PageHeader title="Invoice" />
        <div className="card">
          <EmptyState title="Invoice not found" action={<Link className="btn btn-primary" to="/app/invoices">Back to invoices</Link>}>
            It may have been deleted.
          </EmptyState>
        </div>
      </div>
    );
  }

  /** Applies a rule from lib/invoices; returns an error message or null. */
  const apply = (fn: (d: Db) => Result, success?: string): string | null => {
    const r = fn(db);
    if (!r.ok) return r.error;
    update(() => r.db);
    setDialog(null);
    if (success) setNotice(success);
    return null;
  };
  const at = () => new Date().toISOString();
  const total = invoiceTotal(inv);
  const balance = balanceDue(inv);
  const propName = inv.propertyId ? db.properties.find((p) => p.id === inv.propertyId)?.name : null;
  const booking = inv.bookingId ? db.bookings.find((b) => b.id === inv.bookingId) : null;

  return (
    <div className="page">
      <PageHeader
        title={inv.status === 'draft' ? 'Draft invoice' : `Invoice ${inv.number}`}
        subtitle={
          <span className="row-gap">
            <InvoiceStatusBadge inv={inv} today={today} /> <DeliveryBadge inv={inv} />
            <span className="muted">{inv.customer.name || 'No customer yet'}</span>
          </span>
        }
      >
        <Link to="/app/invoices" className="btn">
          All invoices
        </Link>
      </PageHeader>

      {notice && (
        <p className="banner banner-info" role="status">
          {notice}
        </p>
      )}

      <div className="row-gap invoice-actions" role="group" aria-label="Invoice actions">
        {inv.status === 'draft' && (
          <>
            <Link to={`/app/invoices/${inv.id}/edit`} className="btn">
              Edit draft
            </Link>
            <button type="button" className="btn btn-primary" onClick={() => setDialog('issue')}>
              Issue invoice
            </button>
            <button type="button" className="btn" onClick={() => downloadBytes(renderInvoicePdf(inv), fileName(inv))}>
              Download draft PDF
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (!window.confirm('Delete this draft? It has no number, so nothing else changes.')) return;
                update((d) => ({ ...d, invoices: d.invoices.filter((x) => x.id !== inv.id) }));
                navigate('/app/invoices');
              }}
            >
              Delete draft
            </button>
          </>
        )}
        {inv.status === 'issued' && (
          <>
            <button type="button" className="btn btn-primary" onClick={() => setDialog('send')}>
              {inv.delivery === 'not_sent' ? 'Send' : 'Send again'}
            </button>
            {balance > 0 && (
              <button type="button" className="btn btn-primary" onClick={() => setDialog('payment')}>
                Record payment
              </button>
            )}
            <button type="button" className="btn" onClick={() => downloadBytes(renderInvoicePdf(inv), fileName(inv))}>
              Download PDF
            </button>
            {inv.delivery === 'sent' && (
              <button type="button" className="btn" onClick={() => setDialog('failed')}>
                Mark delivery failed
              </button>
            )}
            {balance > 0 && (
              <button type="button" className="btn" onClick={() => setDialog('due')}>
                Change due date
              </button>
            )}
            {inv.payments.length === 0 ? (
              <button type="button" className="btn btn-danger" onClick={() => setDialog('void')}>
                Void
              </button>
            ) : (
              <span className="muted small">Has payments, so it can't be voided.</span>
            )}
          </>
        )}
        {inv.status === 'void' && (
          <button type="button" className="btn" onClick={() => downloadBytes(renderInvoicePdf(inv), fileName(inv))}>
            Download PDF
          </button>
        )}
      </div>

      {inv.status === 'void' && (
        <p className="banner banner-warn" role="note">
          <span>
            <strong>Void.</strong> Reason: {inv.voidReason}. Void invoices are kept for your records and can't be changed.
          </span>
        </p>
      )}
      {inv.status === 'issued' && inv.delivery === 'failed' && balance > 0 && (
        <p className="banner banner-bad" role="note">
          Delivery failed: {[...inv.history].reverse().find((h) => h.type === 'delivery_failed')?.detail}. Contact details can't be changed on an issued
          invoice: send it again another way, or void it and reissue if the details were wrong.
        </p>
      )}

      <div className="detail-grid">
        <article className="card invoice-doc" aria-label="Invoice document">
          <header className="statement-head">
            <div>
              <p className="strong">{inv.issuer?.name || db.settings.invoice.businessName || db.settings.workspaceName}</p>
              <p className="muted small pre">{inv.issuer?.details ?? db.settings.invoice.businessDetails}</p>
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
          <div>
            <p className="muted small strong">BILL TO</p>
            <p className="strong">{inv.customer.name || '-'}</p>
            {[inv.customer.address, inv.customer.email, inv.customer.phone]
              .filter((x) => x.trim())
              .map((x, i) => (
                <p key={i} className="small pre">
                  {x}
                </p>
              ))}
          </div>
          <TableWrap label="Line items table">
            <table className="table table-compact">
              <caption className="sr-only">Line items</caption>
              <thead>
                <tr>
                  <th scope="col">Description</th>
                  <th scope="col" className="num">Qty</th>
                  <th scope="col" className="num">Unit price</th>
                  <th scope="col" className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((l) => (
                  <tr key={l.id}>
                    <th scope="row" className="wrap">
                      {l.description || <span className="muted">No description</span>}
                    </th>
                    <td className="num">{l.quantity}</td>
                    <td className="num">{l.unitPrice >= 0 ? formatMinor(l.unitPrice, inv.currency) : 'Invalid'}</td>
                    <td className="num">{l.unitPrice >= 0 ? formatMinor(lineTotal(l.quantity, l.unitPrice), inv.currency) : '-'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    Total
                  </th>
                  <td className="num">{formatMinor(total, inv.currency)}</td>
                </tr>
                {amountPaid(inv) > 0 && (
                  <tr>
                    <th scope="row" colSpan={3}>
                      Paid
                    </th>
                    <td className="num">-{formatMinor(amountPaid(inv), inv.currency)}</td>
                  </tr>
                )}
                <tr>
                  <th scope="row" colSpan={3}>
                    Balance due
                  </th>
                  <td className="num">{formatMinor(balance, inv.currency)}</td>
                </tr>
              </tfoot>
            </table>
          </TableWrap>
          {inv.paymentInstructions.trim() && (
            <div>
              <p className="muted small strong">HOW TO PAY</p>
              <p className="pre">{inv.paymentInstructions}</p>
            </div>
          )}
          {inv.notes.trim() && (
            <div>
              <p className="muted small strong">NOTES</p>
              <p className="pre">{inv.notes}</p>
            </div>
          )}
          {(propName || booking) && (
            <p className="muted small">
              Linked to {propName ?? 'a property'}
              {booking ? `, booking ${formatDate(booking.checkIn)} to ${formatDate(booking.checkOut)}` : ''}. (Internal; not printed.)
            </p>
          )}
        </article>

        <div className="detail-side">
          <Panel title="Payments & receipts" info="Each payment you record gets a numbered receipt you can download as proof of payment.">
            {inv.payments.length === 0 ? (
              <p className="muted">{inv.status === 'issued' ? 'No payments recorded yet.' : inv.status === 'draft' ? 'Issue the invoice to record payments.' : 'None.'}</p>
            ) : (
              <ul className="payments">
                {inv.payments.map((p) => (
                  <li key={p.id}>
                    <div className="row-between">
                      <span className="strong">{formatMinor(p.amount, inv.currency)}</span>
                      <span className="muted small">{formatDate(p.date)}</span>
                    </div>
                    <p className="small">
                      {p.receiptNumber} · {paymentMethodLabel(p.method)}
                      {p.reference && <span className="mono"> · {p.reference}</span>}
                    </p>
                    <p className="muted small">Balance after: {formatMinor(balanceAfter(inv, p.id), inv.currency)}</p>
                    <div className="row-gap">
                      <button type="button" className="btn btn-xs" onClick={() => downloadBytes(renderReceiptPdf(inv, p), `${p.receiptNumber}.pdf`)}>
                        Download receipt<span className="sr-only"> {p.receiptNumber}</span>
                      </button>
                      {inv.status === 'issued' && (
                        <button type="button" className="btn btn-xs btn-danger" onClick={() => setDialog({ remove: p })}>
                          Remove<span className="sr-only"> payment {p.receiptNumber}</span>
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="History">
            <ol className="timeline">
              {[...inv.history].reverse().map((h, i) => (
                <li key={i}>
                  <span className="small">{h.detail}</span>
                  <time className="muted small block" dateTime={h.at}>
                    {new Date(h.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}
                  </time>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>

      <Modal title="Issue invoice" open={dialog === 'issue'} onClose={() => setDialog(null)}>
        <IssueDialog inv={inv} db={db} today={today} onCancel={() => setDialog(null)} onIssue={() => apply((d) => issueInvoice(d, inv.id, today, at()), 'Invoice issued. It is now numbered and locked.')} />
      </Modal>
      <Modal title={`Send ${inv.number ?? ''}`} open={dialog === 'send'} onClose={() => setDialog(null)}>
        <SendDialog inv={inv} onCancel={() => setDialog(null)} onSent={(ch, note) => apply((d) => markSent(d, inv.id, ch, at(), note), 'Marked as sent.')} />
      </Modal>
      <Modal title="Record payment" open={dialog === 'payment'} onClose={() => setDialog(null)}>
        <PaymentDialog
          inv={inv}
          today={today}
          onCancel={() => setDialog(null)}
          onSave={(p) => apply((d) => recordPayment(d, inv.id, p, today, at(), newId('pay')), 'Payment recorded. Its receipt is ready to download.')}
        />
      </Modal>
      <Modal title="Void invoice" open={dialog === 'void'} onClose={() => setDialog(null)}>
        <ReasonDialog
          intro={
            inv.payments.length
              ? 'This invoice has payments recorded. Remove them (or refund the customer) before voiding.'
              : `Voiding keeps ${inv.number} on record, marked void, and it can't be undone. To correct a mistake, void it and create a new invoice.`
          }
          label="Reason (required)"
          submit="Void invoice"
          danger
          onCancel={() => setDialog(null)}
          onSubmit={(r) => apply((d) => voidInvoice(d, inv.id, r, at()), 'Invoice voided.')}
        />
      </Modal>
      <Modal title="Mark delivery failed" open={dialog === 'failed'} onClose={() => setDialog(null)}>
        <ReasonDialog
          intro="Use this if the email bounced or the message didn't reach the customer."
          label="What happened?"
          submit="Mark failed"
          onCancel={() => setDialog(null)}
          onSubmit={(r) => apply((d) => markDeliveryFailed(d, inv.id, r, at()), 'Delivery marked as failed.')}
        />
      </Modal>
      <Modal title="Change due date" open={dialog === 'due'} onClose={() => setDialog(null)}>
        <DueDateDialog inv={inv} onCancel={() => setDialog(null)} onSubmit={(date, r) => apply((d) => changeDueDate(d, inv.id, date, r, at()), 'Due date changed.')} />
      </Modal>
      <Modal title="Remove payment" open={typeof dialog === 'object' && dialog !== null} onClose={() => setDialog(null)}>
        {typeof dialog === 'object' && dialog !== null && (
          <ReasonDialog
            intro={`Remove ${dialog.remove.receiptNumber} (${formatMinor(dialog.remove.amount, inv.currency)})? Use this only for a payment recorded by mistake. The receipt number won't be reused.`}
            label="Reason (required)"
            submit="Remove payment"
            danger
            onCancel={() => setDialog(null)}
            onSubmit={(r) => apply((d) => removePayment(d, inv.id, dialog.remove.id, r, at()), 'Payment removed.')}
          />
        )}
      </Modal>
    </div>
  );
}

function IssueDialog({ inv, db, today, onIssue, onCancel }: { inv: Invoice; db: Db; today: string; onIssue: () => string | null; onCancel: () => void }) {
  const { errors, warnings } = validateForIssue(inv, db.invoices, today);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div>
      {errors.length > 0 ? (
        <div className="form-error-box" role="alert">
          <p className="strong">Fix these before issuing:</p>
          <ul>
            {errors.map((e, i) => (
              <li key={i}>
                <Link to={`/app/invoices/${inv.id}/edit#${e.field}`}>{e.message}</Link>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p>
          Issuing assigns the next invoice number and locks the content. After that, corrections are made by voiding and creating a new invoice.
        </p>
      )}
      {warnings.length > 0 && (
        <div className="form-warning">
          <p className="strong">Check:</p>
          <ul>
            {warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </div>
      )}
      {err && (
        <p className="form-error" role="alert">
          {err}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        {errors.length > 0 ? (
          <Link className="btn btn-primary" to={`/app/invoices/${inv.id}/edit#${errors[0].field}`}>
            Go to the first problem
          </Link>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => setErr(onIssue())}>
            Issue {formatMinor(invoiceTotal(inv), inv.currency)} invoice
          </button>
        )}
      </div>
    </div>
  );
}

/** No server: we open the channel the user picks and record what they report. Delivery isn't confirmed automatically. */
function SendDialog({ inv, onSent, onCancel }: { inv: Invoice; onSent: (c: DeliveryChannel, note: string) => string | null; onCancel: () => void }) {
  const [opened, setOpened] = useState<DeliveryChannel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const msg = shareMessage(inv);
  const wa = whatsappNumber(inv.customer.phone);
  const share = canSharePdf();
  const pdf = () => renderInvoicePdf(inv);
  const mailto = `mailto:${encodeURIComponent(inv.customer.email.trim())}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.body)}`;
  const waUrl = wa ? `https://wa.me/${wa}?text=${encodeURIComponent(`${msg.body}`)}` : '';

  if (opened) {
    return (
      <div>
        <p>Did the invoice go out? HostLedger can't see your email or WhatsApp, so it only records what you confirm.</p>
        {err && (
          <p className="form-error" role="alert">
            {err}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => setOpened(null)}>
            Not sent, go back
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setErr(onSent(opened, ''))}>
            Yes, mark as sent
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="send-dialog">
      <p className="muted small">
        There's no email server in this app. Each option below opens your own app with a ready message; attach the PDF if the app doesn't do it for you.
      </p>
      <ol className="send-steps">
        <li>
          <button type="button" className="btn" onClick={() => downloadBytes(pdf(), fileName(inv))}>
            Download PDF
          </button>{' '}
          <span className="muted small">to attach it</span>
        </li>
        <li className="row-gap">
          {share && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                if (await sharePdf(pdf(), fileName(inv), msg.subject, msg.body)) setOpened('share');
              }}
            >
              Share PDF…
            </button>
          )}
          {inv.customer.email.trim() ? (
            <a className="btn" href={mailto} onClick={() => setOpened('email')}>
              Open email to {inv.customer.email}
            </a>
          ) : (
            <span className="muted small">No email address on this invoice.</span>
          )}
          {wa ? (
            <a className="btn" href={waUrl} target="_blank" rel="noreferrer" onClick={() => setOpened('whatsapp')}>
              Open WhatsApp
            </a>
          ) : (
            <span className="muted small">{inv.customer.phone ? 'Phone needs a country code for WhatsApp.' : 'No phone number on this invoice.'}</span>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => setOpened('other')}>
            I sent it another way
          </button>
        </li>
      </ol>
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Close
        </button>
      </div>
    </div>
  );
}

function PaymentDialog({ inv, today, onSave, onCancel }: { inv: Invoice; today: string; onSave: (p: Parameters<typeof recordPayment>[2]) => string | null; onCancel: () => void }) {
  const balance = balanceDue(inv);
  const [f, setF] = useState({ amount: minorToInput(balance, inv.currency), date: today, method: 'mpesa' as InvoicePayment['method'], reference: '', note: '' });
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const amount = parseMoney(f.amount, inv.currency);
        if (amount === null) return setErr('Enter a valid amount, for example 1500 or 1500.50.');
        setErr(onSave({ amount, date: f.date, method: f.method, reference: f.reference, note: f.note }));
      }}
    >
      <p className="muted small">Balance due: {formatMinor(balance, inv.currency)}. A numbered receipt is created for this payment.</p>
      <div className="form-grid">
        <Field label={`Amount (${inv.currency})`} htmlFor="pay-amount">
          <input id="pay-amount" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} autoFocus />
        </Field>
        <Field label="Date received" htmlFor="pay-date">
          <input id="pay-date" type="date" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Method" htmlFor="pay-method">
          <select id="pay-method" className="select" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as InvoicePayment['method'] })}>
            {Object.entries(PAYMENT_METHOD_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
            <option value="other">Other</option>
          </select>
        </Field>
        <Field label="Reference" htmlFor="pay-ref" hint="e.g. M-Pesa code. Searchable.">
          <input id="pay-ref" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} autoComplete="off" spellCheck={false} />
        </Field>
      </div>
      <Field label="Note (optional, printed on the receipt)" htmlFor="pay-note">
        <input id="pay-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
      </Field>
      {err && (
        <p className="form-error" role="alert">
          {err}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Record payment
        </button>
      </div>
    </form>
  );
}

function ReasonDialog({
  intro,
  label,
  submit,
  danger,
  onSubmit,
  onCancel,
}: {
  intro: string;
  label: string;
  submit: string;
  danger?: boolean;
  onSubmit: (reason: string) => string | null;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setErr(onSubmit(reason));
      }}
    >
      <p>{intro}</p>
      <Field label={label} htmlFor="reason">
        <textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus aria-describedby={err ? 'reason-err' : undefined} />
      </Field>
      {err && (
        <p id="reason-err" className="form-error" role="alert">
          {err}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}>
          {submit}
        </button>
      </div>
    </form>
  );
}

function DueDateDialog({ inv, onSubmit, onCancel }: { inv: Invoice; onSubmit: (date: string, reason: string) => string | null; onCancel: () => void }) {
  const [date, setDate] = useState(inv.dueDate);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setErr(onSubmit(date, reason));
      }}
    >
      <Field label="New due date" htmlFor="new-due">
        <input id="new-due" type="date" min={inv.issueDate} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Reason (required, kept in history)" htmlFor="due-reason">
        <input id="due-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {err && (
        <p className="form-error" role="alert">
          {err}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary">
          Change due date
        </button>
      </div>
    </form>
  );
}

