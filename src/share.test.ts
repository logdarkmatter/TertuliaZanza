import { describe, expect, it } from 'vitest';
import { getAccessDestination, getHelpHref, getShareUrl } from './share';

describe('getShareUrl', () => {
  it('builds an absolute URL from an internal hash route', () => {
    expect(getShareUrl('/join?code=ABC')).toBe(`${window.location.origin}/#/join?code=ABC`);
  });
});

describe('getAccessDestination', () => {
  it('accepts known internal routes', () => {
    expect(getAccessDestination('#/groups/abc')).toBe('#/groups/abc');
    expect(getAccessDestination('#/groups/abc/agenda?view=polls')).toBe('#/groups/abc/agenda?view=polls');
    expect(getAccessDestination('#/join?code=ABC')).toBe('#/join?code=ABC');
    expect(getAccessDestination('#/discover')).toBe('#/discover');
    expect(getAccessDestination('#/calendar')).toBe('#/calendar');
    expect(getAccessDestination('#/profile/security')).toBe('#/profile/security');
  });

  it('rejects missing, external, and unknown destinations', () => {
    expect(getAccessDestination(null)).toBeUndefined();
    expect(getAccessDestination('')).toBeUndefined();
    expect(getAccessDestination('https://example.com/#/groups/abc')).toBeUndefined();
    expect(getAccessDestination('javascript:alert(1)')).toBeUndefined();
    expect(getAccessDestination('#/help')).toBeUndefined();
    expect(getAccessDestination('#/groups-evil')).toBeUndefined();
  });
});

describe('getHelpHref', () => {
  it('links to the help page', () => {
    expect(getHelpHref()).toBe('#/help');
  });

  it('preserves the return destination', () => {
    expect(getHelpHref('#/groups/abc')).toBe('#/help?next=%23%2Fgroups%2Fabc');
  });
});
