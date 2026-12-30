'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeSlash, LockKey, ShieldCheck } from '@phosphor-icons/react';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth, type CurrentUser } from '@/components/providers';
import { Button, Input } from '@/components/ui/primitives';

export default function LoginPage() {
  const router = useRouter();
  const { user, isLoading: authLoading, setUser, refetchUser } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!authLoading && user) {
      router.replace('/');
    }
  }, [authLoading, user, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ requires2fa: boolean; user?: CurrentUser | null }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          ...(needs2fa ? { totpCode: totpCode.trim() } : {}),
        }),
      });
      if (res.data.requires2fa) {
        setNeeds2fa(true);
        setSubmitting(false);
        return;
      }
      if (res.data.user) {
        setUser({
          ...res.data.user,
          discordAccount: res.data.user.discordAccount ?? null,
        });
      }
      const verified = await refetchUser();
      if (!verified) {
        setUser(null);
        setError(
          'Login diverifikasi oleh server, tetapi cookie sesi tidak tersimpan di browser. Pastikan browser mengizinkan cookie untuk situs ini lalu coba lagi.'
        );
        return;
      }
      router.replace('/');
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Gagal terhubung ke server API.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-[100dvh] grid-cols-1 bg-[var(--bg-canvas)] lg:grid-cols-12">
      {/* Left Ophelia Brand Column */}
      <div className="relative flex flex-col justify-between overflow-hidden border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 lg:col-span-5 lg:border-b-0 lg:border-r lg:p-12">
        <img
          src="/brand/ophelia-mark.png"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-10 -right-10 h-auto w-64 select-none object-contain opacity-[0.07]"
        />
        <div className="relative z-10">
          <img
            src="/brand/ophelia-logo.png"
            alt="Ophelia Roleplay"
            className="h-12 w-auto object-contain drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)] md:h-14"
          />
          <div className="mt-4 h-0.5 w-16 bg-[var(--accent-primary)]" />
        </div>

        <div className="my-12 max-w-md space-y-4">
          <h1 className="text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
            Gang Attendance & Badside Activity Monitor.
          </h1>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            Rekam kehadiran anggota faction, playtime, dan perpindahan gang secara otomatis
            dari server FiveM Qbox — terintegrasi langsung ke Web Dashboard dan Bot OPHELIA-BADSIDE.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="font-mono font-semibold text-[var(--accent-primary)]">SUMBER DATA</div>
              <div className="mt-1 font-medium text-[var(--text-primary)]">Qbox PlayerData.gang</div>
            </div>
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="font-mono font-semibold text-[var(--accent-primary)]">ZONA KALENDER</div>
              <div className="mt-1 font-medium text-[var(--text-primary)]">Asia/Jakarta (WIB)</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2.5">
          <img
            src="/brand/ophelia-mark.png"
            alt="Ophelia Emblem"
            className="h-5 w-auto object-contain"
          />
          <p className="font-mono text-xs text-[var(--text-secondary)]">
            OPHELIA ROLEPLAY · GAS Platform v1.0
          </p>
        </div>
      </div>

      {/* Right Login Form Column */}
      <div className="flex items-center justify-center p-6 lg:col-span-7 lg:p-12">
        <div className="w-full max-w-sm space-y-6">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Masuk ke Dashboard
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Gunakan akun Owner, Faction Management, Gang Leader, atau Member.
            </p>
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-400">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Username atau Email"
              type="text"
              autoComplete="username"
              placeholder="superadmin"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
            />
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="login-password-input"
                className="text-xs font-medium text-[var(--text-primary)]"
              >
                Kata Sandi
              </label>
              <div className="relative">
                <input
                  id="login-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Masukkan kata sandi"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-3 pr-10 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:border-[var(--accent-primary)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showPassword ? <EyeSlash size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {needs2fa && (
              <Input
                label="Kode Autentikator 2FA (6 Digit)"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                required
              />
            )}

            <Button type="submit" disabled={submitting} className="w-full h-10">
              {needs2fa ? <ShieldCheck size={16} /> : <LockKey size={16} />}
              {submitting ? 'Memverifikasi...' : needs2fa ? 'Verifikasi 2FA & Masuk' : 'Masuk'}
            </Button>
          </form>

          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <Link href="/forgot-password" className="hover:text-[var(--text-primary)] underline-offset-4 hover:underline">
              Lupa kata sandi?
            </Link>
            <Link href="/playtime" className="font-medium text-[var(--accent-primary)] underline-offset-4 hover:underline">
              Lihat Playtime (Tanpa Login)
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
