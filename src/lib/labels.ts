import type { Channel, PaymentMethod, RecordSource } from './types';

export const CHANNEL_LABEL: Record<Channel, string> = { airbnb: 'Airbnb', booking: 'Booking.com', direct: 'Direct', other: 'Referral (Agent)', unknown: 'Unknown channel' };
export const SOURCE_LABEL: Record<RecordSource, string> = { manual: 'Entered manually', ical: 'Imported from iCal file', demo: 'Demo sample' };
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  mpesa: 'M-Pesa',
  card: 'Card',
  bank: 'Bank transfer',
  platform: 'Platform payout',
  cash: 'Cash',
};
