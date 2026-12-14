import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatINR, type FareBreakdown } from '@app/shared';

declare global {
  interface Window {
    google?: any;
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

/** "Sign in with Google" button using Google Identity Services. */
export function GoogleButton({ clientId, onCredential }: { clientId: string; onCredential: (credential: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;
  useEffect(() => {
    loadScript('https://accounts.google.com/gsi/client').then(() => {
      window.google.accounts.id.initialize({ client_id: clientId, callback: (r: { credential: string }) => cb.current(r.credential) });
      window.google.accounts.id.renderButton(ref.current, { theme: 'outline', size: 'large', width: 280, text: 'continue_with' });
    });
  }, [clientId]);
  return <div ref={ref} className="google-btn" />;
}

export interface RazorpaySuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export async function openRazorpay(opts: {
  keyId: string;
  orderId: string;
  amountPaise: number;
  description: string;
  prefill?: { name?: string; email?: string; contact?: string };
}): Promise<RazorpaySuccess> {
  await loadScript('https://checkout.razorpay.com/v1/checkout.js');
  return new Promise((resolve, reject) => {
    const rzp = new (window as any).Razorpay({
      key: opts.keyId,
      order_id: opts.orderId,
      amount: opts.amountPaise,
      currency: 'INR',
      name: 'Driver Booking',
      description: opts.description,
      prefill: opts.prefill,
      theme: { color: '#0f766e' },
      handler: (r: RazorpaySuccess) => resolve(r),
      modal: { ondismiss: () => reject(new Error('Payment cancelled')) },
    });
    rzp.on('payment.failed', (r: any) => reject(new Error(r.error?.description ?? 'Payment failed')));
    rzp.open();
  });
}

export function ErrorText({ error }: { error: string | null | undefined }) {
  return error ? <p className="error">{error}</p> : null;
}

export function Card({ title, children, actions }: { title?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {title && <h2>{title}</h2>}
      {children}
      {actions && <div className="actions">{actions}</div>}
    </section>
  );
}

export function FareTable({ fare, showSplit }: { fare: FareBreakdown; showSplit?: boolean }) {
  return (
    <table className="fare">
      <tbody>
        <tr>
          <td>Trip time</td>
          <td>{formatDuration(fare.durationMinutes)} (billed {formatDuration(fare.billedMinutes)})</td>
        </tr>
        <tr>
          <td>Base fare</td>
          <td>{formatINR(fare.baseFarePaise)}</td>
        </tr>
        {fare.extraFarePaise > 0 && (
          <tr>
            <td>Extra time ({formatDuration(fare.extraMinutes)})</td>
            <td>{formatINR(fare.extraFarePaise)}</td>
          </tr>
        )}
        {fare.nightSurchargePaise > 0 && (
          <tr>
            <td>Night charge</td>
            <td>{formatINR(fare.nightSurchargePaise)}</td>
          </tr>
        )}
        <tr className="total">
          <td>Total</td>
          <td>{formatINR(fare.totalPaise)}</td>
        </tr>
        {showSplit && (
          <>
            <tr>
              <td>Platform fee</td>
              <td>−{formatINR(fare.commissionPaise)}</td>
            </tr>
            <tr className="total">
              <td>Your earning</td>
              <td>{formatINR(fare.driverEarningPaise)}</td>
            </tr>
          </>
        )}
      </tbody>
    </table>
  );
}

export function OtpDisplay({ label, otp }: { label: string; otp: string }) {
  return (
    <div className="otp-display ph-no-capture">
      <span>{label}</span>
      <strong>{otp.split('').join(' ')}</strong>
    </div>
  );
}

/** Two-step phone + OTP form, used for driver sign-in and customer phone verification. */
export function PhoneOtpForm({
  onSend,
  onVerify,
  submitLabel = 'Verify',
}: {
  onSend: (phone: string) => Promise<{ devCode?: string }>;
  onVerify: (phone: string, code: string) => Promise<unknown>;
  submitLabel?: string;
}) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!sent)
          act(async () => {
            const r = await onSend(phone);
            setDevCode(r.devCode);
            setSent(true);
          });
        else act(async () => void (await onVerify(phone, code)));
      }}
    >
      <label>
        Mobile number
        <div className="phone-input">
          <span>+91</span>
          <input
            inputMode="numeric"
            autoComplete="tel-national"
            maxLength={10}
            value={phone}
            disabled={sent}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
            placeholder="98765 43210"
            required
          />
        </div>
      </label>
      {sent && (
        <label>
          OTP sent by SMS
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            autoFocus
            required
          />
          {devCode && <small className="muted ph-no-capture">Dev mode OTP: {devCode}</small>}
        </label>
      )}
      <ErrorText error={error} />
      <button className="primary" disabled={busy}>
        {sent ? submitLabel : 'Send OTP'}
      </button>
      {sent && (
        <button type="button" className="link" onClick={() => (setSent(false), setCode(''))}>
          Change number
        </button>
      )}
    </form>
  );
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
}

export function formatElapsed(fromMs: number, now: number): string {
  const s = Math.max(0, Math.floor((now - fromMs) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function Stars({ value }: { value: number | null | undefined }) {
  if (value == null) return <span className="muted">New</span>;
  return <span title={value.toFixed(2)}>★ {value.toFixed(1)}</span>;
}
