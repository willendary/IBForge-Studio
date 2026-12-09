export interface TelemetryState {
  enabled: boolean;
  configured: boolean;
  installId: string;
  host: string;
}

export type TelemetryPrimitive = string | number | boolean;

export function extractFirebirdMajorVersion(serverVersion?: string): string {
  const match = String(serverVersion || '').match(/(\d+\.\d+)/);
  return match ? match[1] : 'unknown';
}

export function trackTelemetryEvent(
  event: string,
  properties?: Record<string, TelemetryPrimitive>
): void {
  if (typeof window === 'undefined') return;
  const bridge = window.ibforgeDesktop?.telemetry;
  if (!bridge?.capture) return;
  void bridge.capture(event, properties).catch(() => {
    // Silent by design: telemetry must never disrupt IDE workflows
  });
}

export async function getTelemetryState(): Promise<TelemetryState> {
  if (typeof window !== 'undefined' && window.ibforgeDesktop?.telemetry?.getState) {
    try {
      return await window.ibforgeDesktop.telemetry.getState();
    } catch {
      // fall through
    }
  }
  return {
    enabled: false,
    configured: false,
    installId: 'modo-web-local',
    host: 'https://us.i.posthog.com',
  };
}

export async function setTelemetryEnabled(enabled: boolean): Promise<TelemetryState> {
  if (typeof window !== 'undefined' && window.ibforgeDesktop?.telemetry?.setEnabled) {
    try {
      return await window.ibforgeDesktop.telemetry.setEnabled(enabled);
    } catch {
      // fall through
    }
  }
  return getTelemetryState();
}

export async function resetTelemetryInstallId(): Promise<TelemetryState> {
  if (typeof window !== 'undefined' && window.ibforgeDesktop?.telemetry?.resetId) {
    try {
      return await window.ibforgeDesktop.telemetry.resetId();
    } catch {
      // fall through
    }
  }
  return getTelemetryState();
}
