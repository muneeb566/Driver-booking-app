import { useEffect, useRef } from 'react';
import posthog from 'posthog-js';
import type { PublicConfig, User } from '@app/shared';

export type AppName = 'customer' | 'driver' | 'admin';

let started = false;

/**
 * Starts PostHog once the server config says it is enabled, and ties events to the
 * signed-in user. People are identified as "<role>-<id>" because one Google account can
 * hold a customer, a driver and an admin account. No email or phone is sent.
 */
export function useAnalytics(app: AppName, config: PublicConfig | null | undefined, user: User | null | undefined) {
  const identified = useRef<string | null>(null);
  const settings = config?.posthog;

  useEffect(() => {
    if (!settings || started) return;
    started = true;
    posthog.init(settings.key, {
      api_host: settings.host,
      defaults: '2025-05-24',
      person_profiles: 'identified_only',
      // The ops dashboard shows customers' and drivers' personal details and documents.
      disable_session_recording: app === 'admin',
      session_recording: { maskAllInputs: true },
    });
    posthog.register({ app });
  }, [settings, app]);

  useEffect(() => {
    if (!settings) return;
    if (user) {
      const id = `${user.role}-${user.id}`;
      if (identified.current !== id) {
        posthog.identify(id, { role: user.role, app });
        identified.current = id;
      }
    } else if (user === null && identified.current) {
      posthog.reset();
      identified.current = null;
    }
  }, [settings, user, app]);
}

/** Records a product event. Does nothing until PostHog has started. */
export function track(event: string, properties?: Record<string, unknown>) {
  if (started) posthog.capture(event, properties);
}
