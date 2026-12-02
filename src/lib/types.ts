/** Dates are ISO calendar dates (YYYY-MM-DD). Ranges are [start, end): end is exclusive. */
export type ISODate = string;

export type Channel = 'airbnb' | 'booking' | 'direct' | 'other';
export type BookingStatus = 'confirmed' | 'cancelled';
/** Where a record came from. 'demo' records are sample data and never synced. */
export type RecordSource = 'manual' | 'ical' | 'demo';

export interface Property {
  id: string;
  name: string;
  location: string;
  /** First night the property is available to book. Nights before this are not "available". */
  listedSince: ISODate | null;
  /** Matches the "key" of feeds in the nightly iCal sync. Optional. */
  syncKey?: string;
  source: RecordSource;
}

export interface Booking {
  id: string;
  propertyId: string;
  guestName: string;
  checkIn: ISODate;
  checkOut: ISODate;
  /** Amount received for the whole stay (every saved booking counts as paid), before charges and tax. */
  amount: number;
  channel: Channel;
  status: BookingStatus;
  /** Legacy: kept so stored bookings load unchanged. No longer read: every saved booking counts as paid. */
  payoutReceived: boolean;
  cleanerId: string | null;
  notes: string;
  /** Optional; older saved bookings don't have these fields. */
  paymentMethod?: PaymentMethod | null;
  /** e.g. an M-Pesa transaction code. */
  paymentRef?: string;
  source: RecordSource;
}

export type PaymentMethod = 'mpesa' | 'card' | 'bank' | 'platform' | 'cash';

export const TAX_CATEGORY = 'Tax payment';
/** Categories counted as utilities for cost-per-night. */
export const UTILITY_CATEGORIES = ['Utilities', 'Electricity', 'Water'] as const;
export const CHARGE_CATEGORIES = [
  'Cleaning',
  'Utilities',
  'Electricity',
  'Water',
  'Internet',
  'Maintenance',
  'Supplies',
  'Rent / mortgage',
  'Service charge',
  'Platform fees',
  'Insurance',
  'Other',
  TAX_CATEGORY,
] as const;

export interface Charge {
  id: string;
  /** null = portfolio-wide charge, not tied to one property. */
  propertyId: string | null;
  category: string;
  description: string;
  amount: number;
  /** Date the cost was incurred. Used to place it in a period. */
  date: ISODate;
  dueDate: ISODate;
  paid: boolean;
  /** Set when generated from a recurring charge template. */
  recurringId: string | null;
  source: RecordSource;
}

export type Frequency = 'monthly' | 'quarterly' | 'yearly';

export interface RecurringCharge {
  id: string;
  propertyId: string | null;
  category: string;
  description: string;
  amount: number;
  frequency: Frequency;
  startDate: ISODate;
  endDate: ISODate | null;
  /** Days between the occurrence date and its due date. */
  dueAfterDays: number;
  active: boolean;
  /** Occurrence dates the user deleted; they are not regenerated. */
  skippedDates: ISODate[];
  source: RecordSource;
}

export interface Cleaner {
  id: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  source: RecordSource;
}

/** An event imported from an iCal file, waiting to be accepted as a booking. */
export interface SyncedEvent {
  id: string;
  propertyId: string;
  uid: string;
  summary: string;
  checkIn: ISODate;
  checkOut: ISODate;
  importedAt: string;
  state: 'pending' | 'accepted' | 'dismissed';
  /** 'file' = manual .ics import; 'nightly' = encrypted nightly feed. */
  origin?: 'file' | 'nightly';
  channel?: Channel;
  /** Summary looks like an owner block rather than a reservation. */
  maybeBlock?: boolean;
}

export type TaxBasis = 'gross' | 'profit';
export type ThemePref = 'system' | 'light' | 'dark';

export interface Settings {
  currency: string;
  theme: ThemePref;
  /** Estimated tax rate in percent. Default 0. Not tax advice. */
  taxRate: number;
  taxBasis: TaxBasis;
  workspaceName: string;
  userName: string;
  userEmail: string;
  /** Passphrase for the encrypted nightly sync feed. Stays in this browser. */
  syncPassphrase: string;
  lastSync: SyncStatus | null;
  invoice: InvoiceSettings;
}

export interface InvoiceSettings {
  /** Business name and details printed on invoices (address, phone, tax number if any). */
  businessName: string;
  businessDetails: string;
  /** Default payment instructions, e.g. bank or M-Pesa details. */
  paymentInstructions: string;
  numberPrefix: string;
  /** Next sequence numbers; only advance when an invoice is issued or a payment is recorded. */
  nextNumber: number;
  nextReceiptNumber: number;
  termsDays: number;
}

export interface SyncStatus {
  checkedAt: string;
  /** When the nightly job generated the feed. */
  generatedAt: string | null;
  ok: boolean;
  message: string;
  feeds: { key: string; channel: Channel; ok: boolean; error?: string; eventCount: number }[];
  added: number;
}

export interface Db {
  version: 1;
  properties: Property[];
  bookings: Booking[];
  charges: Charge[];
  recurring: RecurringCharge[];
  cleaners: Cleaner[];
  synced: SyncedEvent[];
  settings: Settings;
  feedback: { at: string; text: string }[];
  invoices: Invoice[];
}

/** Money on invoices is integer minor units (e.g. cents) in the invoice's currency. */
export interface InvoiceLine {
  id: string;
  description: string;
  /** Up to 2 decimals. */
  quantity: number;
  unitPrice: number;
}

export interface InvoiceCustomer {
  name: string;
  email: string;
  /** International format with country code, for WhatsApp. */
  phone: string;
  address: string;
}

export interface InvoicePayment {
  id: string;
  receiptNumber: string;
  date: ISODate;
  amount: number;
  method: PaymentMethod | 'other';
  reference: string;
  note: string;
  recordedAt: string;
}

export type DeliveryChannel = 'email' | 'whatsapp' | 'share' | 'download' | 'other';

export interface InvoiceEvent {
  at: string;
  type: 'created' | 'issued' | 'sent' | 'delivery_failed' | 'payment' | 'payment_removed' | 'voided' | 'due_date_changed';
  detail: string;
}

export interface Invoice {
  id: string;
  /** Assigned when issued; null while a draft. */
  number: string | null;
  status: 'draft' | 'issued' | 'void';
  customer: InvoiceCustomer;
  /** Business details frozen at issue (copied from settings). */
  issuer: { name: string; details: string } | null;
  currency: string;
  issueDate: ISODate;
  dueDate: ISODate;
  lines: InvoiceLine[];
  notes: string;
  paymentInstructions: string;
  propertyId: string | null;
  bookingId: string | null;
  delivery: 'not_sent' | 'sent' | 'failed';
  payments: InvoicePayment[];
  voidReason: string | null;
  history: InvoiceEvent[];
  createdAt: string;
  issuedAt: string | null;
  source: RecordSource;
}

export const DEFAULT_SETTINGS: Settings = {
  currency: 'KES',
  theme: 'system',
  taxRate: 0,
  taxBasis: 'gross',
  workspaceName: 'My workspace',
  userName: '',
  userEmail: '',
  syncPassphrase: '',
  lastSync: null,
  invoice: {
    businessName: '',
    businessDetails: '',
    paymentInstructions: '',
    numberPrefix: 'INV-',
    nextNumber: 1,
    nextReceiptNumber: 1,
    termsDays: 14,
  },
};

export function emptyDb(): Db {
  return {
    version: 1,
    properties: [],
    bookings: [],
    charges: [],
    recurring: [],
    cleaners: [],
    synced: [],
    settings: { ...DEFAULT_SETTINGS, invoice: { ...DEFAULT_SETTINGS.invoice } },
    feedback: [],
    invoices: [],
  };
}
