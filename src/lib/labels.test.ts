import { describe, expect, it } from 'vitest';
import { CHANNEL_LABEL } from './labels';
import { isPlatformChannel, paymentStatusLabel } from './bookingPayments';

describe('channel labels', () => {
  it('shows the stored channel "other" as Referral (Agent); other names unchanged', () => {
    expect(CHANNEL_LABEL).toEqual({ airbnb: 'Airbnb', booking: 'Booking.com', direct: 'Direct', other: 'Referral (Agent)', unknown: 'Unknown channel' });
  });

  it('Unknown channel is paid like direct (not a platform payout)', () => {
    expect(isPlatformChannel('unknown')).toBe(false);
  });

  it('Referral (Agent) still behaves as direct', () => {
    expect(isPlatformChannel('other')).toBe(false);
    const b = { channel: 'other' as const, amount: 1000, payments: [{ id: 'f', type: 'full' as const, amount: 1000, date: '2026-12-20', method: null, reference: '' }] };
    expect(paymentStatusLabel(b, '2026-12-02')).toBe('Payment expected');
  });
});
