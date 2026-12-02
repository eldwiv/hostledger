import { describe, expect, it } from 'vitest';
import { authMessage } from './AuthGate';

describe('authMessage', () => {
  it('gives the same answer for a wrong password and an unknown email', () => {
    expect(authMessage({ code: 'invalid_credentials' })).toBe('Email or password is incorrect.');
  });
  it('explains the testing-only email restriction and unknown errors without detail', () => {
    expect(authMessage({ code: 'email_address_not_authorized' })).toContain('in testing');
    expect(authMessage({ code: 'something_new' })).toBe('Something went wrong. Check your connection and try again.');
    expect(authMessage(null)).toBe('Something went wrong. Check your connection and try again.');
  });
});
