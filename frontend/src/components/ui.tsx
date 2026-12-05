import { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

export function Button({ variant = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' }) {
  const styles = {
    primary: 'bg-gold text-navy hover:brightness-105 font-bold',
    ghost: 'bg-transparent border border-navy/25 text-navy hover:bg-navy/5',
    danger: 'bg-danger text-white hover:brightness-110 font-bold',
  }[variant];
  return <button {...p} className={`rounded-lg px-4 py-2 text-sm transition disabled:opacity-50 disabled:cursor-not-allowed ${styles} ${className}`} />;
}

export function Field({ label, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <input {...p} className="w-full rounded-lg border border-navy/20 bg-white px-3 py-2 outline-none focus:border-gold" />
      {hint && <span className="mt-1 block text-xs text-navy/60">{hint}</span>}
    </label>
  );
}

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-navy/10">
      {(title || actions) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export const ErrorText = ({ children }: { children?: ReactNode }) =>
  children ? <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{children}</p> : null;

export const Badge = ({ children, tone = 'navy' }: { children: ReactNode; tone?: 'navy' | 'gold' | 'danger' | 'ok' }) => {
  const t = { navy: 'bg-navy/10 text-navy', gold: 'bg-gold/25 text-navy', danger: 'bg-danger/10 text-danger', ok: 'bg-ok/10 text-ok' }[tone];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
};
