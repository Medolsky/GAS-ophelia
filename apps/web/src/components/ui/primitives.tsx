'use client';

import React from 'react';
import { WarningCircle, ArrowsClockwise } from '@phosphor-icons/react';

export function Panel({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${className}`}
    >
      {children}
    </div>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary:
      'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] border border-transparent',
    secondary:
      'bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)]',
    danger:
      'bg-red-600/10 text-red-600 hover:bg-red-600 hover:text-white border border-red-600/35',
    ghost:
      'bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-transparent',
  };
  const sizes = {
    sm: 'px-2.5 py-1.5 text-xs',
    md: 'px-3.5 py-2 text-sm',
  };

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Input({
  label,
  helper,
  error,
  id,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  helper?: string;
  error?: string;
}) {
  const inputId = id || (label ? `in-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className="text-xs font-medium text-[var(--text-primary)]">
          {label}
        </label>
      )}
      <input
        id={inputId}
        {...props}
        className={`h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:border-[var(--accent-primary)] focus:outline-none ${className}`}
      />
      {helper && !error && <p className="text-xs text-[var(--text-secondary)]">{helper}</p>}
      {error && <p className="text-xs text-[var(--status-critical)]">{error}</p>}
    </div>
  );
}

export function Select({
  label,
  id,
  children,
  className = '',
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  const selectId = id || (label ? `sel-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={selectId} className="text-xs font-medium text-[var(--text-primary)]">
          {label}
        </label>
      )}
      <select
        id={selectId}
        {...props}
        className={`h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none ${className}`}
      >
        {children}
      </select>
    </div>
  );
}

type BadgeTone = 'present' | 'warning' | 'critical' | 'exempt' | 'accent' | 'neutral';

export function StatusBadge({
  tone = 'neutral',
  children,
  liveDot = false,
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  liveDot?: boolean;
}) {
  const styles: Record<BadgeTone, string> = {
    present: 'bg-emerald-600/12 text-emerald-700 dark:text-emerald-400 border-emerald-600/25',
    warning: 'bg-amber-600/12 text-amber-700 dark:text-amber-400 border-amber-600/25',
    critical: 'bg-red-600/12 text-red-600 border-red-600/30',
    exempt: 'bg-zinc-500/12 text-[var(--text-secondary)] border-zinc-500/30',
    accent: 'bg-red-600/12 text-red-600 border-red-600/30',
    neutral: 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium border ${styles[tone]}`}
    >
      {liveDot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function statusToTone(status: string): BadgeTone {
  switch (status.toUpperCase()) {
    case 'ONLINE':
    case 'ACTIVE':
    case 'PRESENT':
    case 'APPROVED':
    case 'COMPLETED':
    case 'NORMAL':
      return 'present';
    case 'PARTIAL':
    case 'WARNING':
    case 'PENDING':
    case 'DEGRADED':
    case 'QUEUED':
    case 'PROCESSING':
    case 'RECOVERED':
      return 'warning';
    case 'OFFLINE':
    case 'ABSENT':
    case 'CRITICAL':
    case 'INACTIVE':
    case 'INTERRUPTED':
    case 'INVALID':
    case 'REJECTED':
    case 'REVOKED':
    case 'FAILED':
    case 'LOCKED':
      return 'critical';
    case 'EXEMPT':
    case 'CLOSED':
      return 'exempt';
    default:
      return 'neutral';
  }
}

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-[var(--border-subtle)]">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid gap-4 px-4 py-3.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, c) => (
            <div key={c} className="h-4 rounded bg-[var(--bg-elevated)] animate-pulse" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-start justify-center gap-2 px-6 py-12 text-left">
      <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
      <p className="max-w-lg text-xs leading-relaxed text-[var(--text-secondary)]">{description}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/8 px-4 py-3">
      <div className="flex items-center gap-2.5 text-sm text-rose-400">
        <WarningCircle size={18} weight="regular" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <ArrowsClockwise size={14} />
          Coba Lagi
        </Button>
      )}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Konfirmasi',
  danger = true,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-xl">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Batal
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-5 md:flex-row md:items-end md:justify-between">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)] md:text-2xl">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
