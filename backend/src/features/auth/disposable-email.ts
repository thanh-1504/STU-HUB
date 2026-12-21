import { isDisposableEmail as isOnBlocklist } from 'disposable-email-domains-js';

/** True when the email's domain (or a parent domain) is a known throwaway mail service. */
export function isDisposableEmail(email: string): boolean {
  return isOnBlocklist(email);
}
