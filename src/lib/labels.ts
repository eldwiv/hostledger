import type { Channel, RecordSource } from './types';

export const CHANNEL_LABEL: Record<Channel, string> = { airbnb: 'Airbnb', booking: 'Booking.com', direct: 'Direct', other: 'Other' };
export const SOURCE_LABEL: Record<RecordSource, string> = { manual: 'Entered manually', ical: 'Imported from iCal file', demo: 'Demo sample' };
