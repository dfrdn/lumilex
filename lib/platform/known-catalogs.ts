/*
 * Catalogs an operator can add in one step on /platform/apps ("Use the
 * Lumilex catalog"). A platform constant, the same for every instance and
 * never per firm: it only pre-fills the form, and the operator still confirms
 * the address and pastes the signing key the catalog's maintainers publish
 * with it. A key is never shipped in code, so a compromised build cannot pin
 * one.
 */

export interface KnownCatalog {
  id: string;
  name: string;
  url: string;
  /** Where the maintainers publish the current signing keys, for the operator to copy from. */
  keysAt: string;
}

export const KNOWN_CATALOGS: readonly KnownCatalog[] = [
  {
    id: 'lumilex',
    name: 'Lumilex catalog',
    url: 'https://apps.lumilex.co/catalog.json',
    keysAt: 'https://apps.lumilex.co/keys.json',
  },
];
