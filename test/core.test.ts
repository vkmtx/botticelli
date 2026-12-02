import { describe, expect, it } from 'vitest';
import { CapabilityError, SourceError } from '../src/core/errors.js';

describe('core errors', () => {
  it('a capability error names the source, the capability and the reason', () => {
    const err = new CapabilityError('pinterest', 'visualSearch', 'needs a logged-in session');
    expect(err.message).toBe('pinterest cannot visualSearch: needs a logged-in session');
    expect(err.capability).toBe('visualSearch');
  });

  it('a source error keeps the HTTP-like status for failover decisions', () => {
    expect(new SourceError('pinterest', 'Login required', 412).status).toBe(412);
    expect(new SourceError('pinterest', 'boom').status).toBeUndefined();
  });
});
