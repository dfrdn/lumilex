import { describe, expect, it } from 'vitest';
import { isValidChallenge, isValidVerifier, s256Challenge, verifierMatches } from './pkce';

describe('PKCE S256', () => {
  // RFC 7636, Appendix B.
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

  it('matches the RFC 7636 vector', () => {
    expect(s256Challenge(verifier)).toBe(challenge);
    expect(verifierMatches(verifier, challenge)).toBe(true);
  });

  it('refuses a wrong verifier, and the plain method (the challenge as its own verifier)', () => {
    expect(verifierMatches(`${verifier.slice(0, -1)}x`, challenge)).toBe(false);
    expect(verifierMatches(challenge, challenge)).toBe(false);
  });

  it('holds verifiers and challenges to their shapes', () => {
    expect(isValidVerifier('short')).toBe(false);
    expect(isValidVerifier('a'.repeat(129))).toBe(false);
    expect(isValidVerifier(`${'a'.repeat(42)} `)).toBe(false);
    expect(isValidVerifier('a'.repeat(43))).toBe(true);
    expect(isValidChallenge(challenge)).toBe(true);
    expect(isValidChallenge(`${challenge}=`)).toBe(false);
  });
});
