import 'server-only';
import * as Sentry from '@sentry/nextjs';
import {operatorAlerts} from './operatorAlertCopy';

/**
 * E-mails the operator through the existing Sentry rule for new production issues.
 * Codes only: never pass wallets, invite codes or amounts. An alert that cannot be sent must not stop a worker.
 */
export async function notifyOperator(codes: readonly string[]) {
  const alerts = operatorAlerts(codes, Date.now());
  if (!alerts.length) return;
  try {
    for (const {code, message, action, fingerprint} of alerts) {
      Sentry.captureMessage(message, {level: 'fatal', fingerprint, tags: {operator_alert: code}, extra: {action}});
    }
    await Sentry.flush(2000);
  } catch {
    console.warn('VeInvite operator alert not sent', alerts.map(a => a.code));
  }
}
