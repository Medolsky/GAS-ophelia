'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarBlank,
  CalendarDots,
  ClockCounterClockwise,
  Eye,
  EyeSlash,
  LockKey,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import type { PlaytimeResetPeriod } from '@gas/shared';
import { ApiClientError, apiFetch } from '@/lib/api';
import { Button, Input, Select } from '@/components/ui/primitives';

export interface PlaytimeResetGangOption {
  id?: string;
  gangKey?: string;
  label: string;
}

export interface PlaytimeResetResult {
  resetAt: string;
  period: PlaytimeResetPeriod;
  periodLabel: string;
  gangId: string | null;
  gangKey: string | null;
  gangLabel: string;
}

interface PlaytimeResetModalProps {
  open: boolean;
  onClose: () => void;
  gangs?: PlaytimeResetGangOption[];
  defaultScopeValue?: string; // gangId or gangKey depending on scopeMode
  scopeMode?: 'gangKey' | 'gangId';
  onSuccess?: (result: PlaytimeResetResult) => void;
}

const PERIOD_OPTIONS: Array<{
  value: PlaytimeResetPeriod;
  title: string;
  badge: string;
  description: string;
  icon: React.ComponentType<{ size?: number; weight?: 'regular' | 'fill' }>;
}> = [
  {
    value: 'weekly',
    title: 'Perminggu',
    badge: 'Weekly',
    description: 'Reset playtime minggu ini ke 0m. Data Bulan Ini & All Time tetap utuh.',
    icon: CalendarBlank,
  },
  {
    value: 'monthly',
    title: 'Perbulan',
    badge: 'Monthly',
    description: 'Reset playtime bulan ini ke 0m. Data All Time tetap utuh.',
    icon: CalendarDots,
  },
  {
    value: 'all_time',
    title: 'All Time',
    badge: 'Semua Waktu',
    description: 'Reset Hari Ini, Minggu Ini, Bulan Ini, dan All Time ke 0m mulai detik ini.',
    icon: ClockCounterClockwise,
  },
];

export function PlaytimeResetModal({
  open,
  onClose,
  gangs = [],
  defaultScopeValue = '',
  scopeMode = 'gangKey',
  onSuccess,
}: PlaytimeResetModalProps) {
  const qc = useQueryClient();

  const [period, setPeriod] = useState<PlaytimeResetPeriod>('weekly');
  const [scopeValue, setScopeValue] = useState(defaultScopeValue);
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setScopeValue(defaultScopeValue);
      setPassword('');
      setReason('');
      setErrorMsg(null);
      setShowPassword(false);
    }
  }, [open, defaultScopeValue]);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        period,
        password,
        reason: reason.trim() || undefined,
      };
      if (scopeValue) {
        if (scopeMode === 'gangId') {
          payload.gangId = scopeValue;
        } else {
          payload.gangKey = scopeValue;
        }
      }
      return apiFetch<PlaytimeResetResult>('/public/playtime/reset', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      setErrorMsg(null);
      setPassword('');
      setReason('');
      void qc.invalidateQueries({ queryKey: ['public', 'playtime'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['gangs'] });
      void qc.invalidateQueries({ queryKey: ['players'] });
      void qc.invalidateQueries({ queryKey: ['playtime'] });
      onSuccess?.(res.data);
      onClose();
    },
    onError: (err) => {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal mereset playtime. Periksa koneksi atau coba lagi.'
      );
    },
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mutation.isPending) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, mutation.isPending, onClose]);

  if (!open) return null;

  const selectedScopeLabel = scopeValue
    ? gangs.find((g) => (scopeMode === 'gangId' ? g.id : g.gangKey) === scopeValue)?.label ??
      scopeValue
    : 'Semua Gang';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setErrorMsg('Masukkan password reset playtime terlebih dahulu.');
      return;
    }
    setErrorMsg(null);
    mutation.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="playtime-reset-title"
      onClick={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-red-600/30 bg-red-600/12 text-[var(--accent-primary)]">
              <LockKey size={17} weight="fill" />
            </div>
            <div>
              <h2 id="playtime-reset-title" className="text-base font-semibold text-[var(--text-primary)]">
                Reset Playtime
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Dilindungi password · Histori sesi & audit tetap tersimpan aman.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={mutation.isPending}
            onClick={onClose}
            aria-label="Tutup dialog reset playtime"
            className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          {/* Period Selector */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[var(--text-primary)]">
              Pilih Periode yang Ingin Direset
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {PERIOD_OPTIONS.map((opt) => {
                const active = period === opt.value;
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setPeriod(opt.value);
                      setErrorMsg(null);
                    }}
                    className={`flex flex-col items-start gap-1 rounded-md border p-3 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10 text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--text-secondary)]/50 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <Icon
                        size={16}
                        weight={active ? 'fill' : 'regular'}
                      />
                      <span
                        className={`font-mono text-[10px] font-medium ${
                          active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    </div>
                    <span className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                      {opt.title}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {PERIOD_OPTIONS.find((p) => p.value === period)?.description}
            </p>
          </div>

          {/* Scope Selector */}
          {gangs.length > 0 && (
            <Select
              label="Target Cakupan Gang"
              value={scopeValue}
              onChange={(e) => setScopeValue(e.target.value)}
            >
              <option value="">Semua Gang (Global)</option>
              {gangs.map((g) => {
                const val = scopeMode === 'gangId' ? g.id ?? '' : g.gangKey ?? '';
                if (!val) return null;
                return (
                  <option key={val} value={val}>
                    {g.label}
                  </option>
                );
              })}
            </Select>
          )}

          {/* Optional Reason */}
          <Input
            label="Catatan / Alasan (Opsional)"
            placeholder="Misal: Evaluasi mingguan / awal bulan / wipe season"
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />

          {/* Password Field */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="playtime-reset-password-input"
              className="text-xs font-medium text-[var(--text-primary)]"
            >
              Password Reset Playtime
            </label>
            <div className="relative">
              <input
                id="playtime-reset-password-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Masukkan password reset..."
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                required
                className="h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-3 pr-10 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:border-[var(--accent-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showPassword ? <EyeSlash size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Password dapat diubah kapan saja oleh Admin melalui menu System Settings.
            </p>
          </div>

          {/* All Time Warning Callout */}
          {period === 'all_time' && (
            <div className="flex items-start gap-2.5 rounded-md border border-red-600/35 bg-red-600/10 px-3 py-2.5 text-xs text-red-700 dark:text-red-300">
              <WarningCircle size={16} className="mt-0.5 shrink-0" />
              <span>
                Mode <strong>All Time</strong> akan mereset angka playtime Hari Ini, Minggu Ini,
                Bulan Ini, dan All Time untuk <strong>{selectedScopeLabel}</strong> kembali ke{' '}
                <strong className="font-mono">0m</strong> mulai sekarang.
              </span>
            </div>
          )}

          {/* Error Banner */}
          {errorMsg && (
            <div className="flex items-center gap-2 rounded-md border border-red-600/35 bg-red-600/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
              <WarningCircle size={15} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={mutation.isPending}
              onClick={onClose}
            >
              Batal
            </Button>
            <Button
              type="submit"
              variant={period === 'all_time' ? 'danger' : 'primary'}
              disabled={mutation.isPending || !password.trim()}
            >
              <LockKey size={15} />
              {mutation.isPending
                ? 'Mereset...'
                : `Reset ${PERIOD_OPTIONS.find((p) => p.value === period)?.title}`}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
