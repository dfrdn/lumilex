/*
 * Which switch an app's API access rides on: the firm's own (internal) apps on
 * the Developer API, apps from outside on Connected apps. A token, a webhook
 * delivery and the staff webhook routes all ask this, so switching either off
 * stops exactly its own apps.
 */
export type ApiFeature = 'api_access' | 'connected_apps';

export function apiFeatureFor(kind: string): ApiFeature {
  return kind === 'connected' ? 'connected_apps' : 'api_access';
}

/** The built-in app that carries the switch, for the instance's block list. */
export function apiCarrierApp(kind: string): 'developer-api' | 'connected-apps' {
  return kind === 'connected' ? 'connected-apps' : 'developer-api';
}
