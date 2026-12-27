'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiFetch, ApiClientError } from '@/lib/api';
import { Button, Input, Panel } from '@/components/ui/primitives';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/auth/password/forgot', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setMessage(res.data.message);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Gagal mengirim permintaan.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg-canvas)] p-6">
      <Panel className="w-full max-w-md overflow-hidden">
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-6 py-4">
          <img src="/brand/ophelia-logo.png" alt="Ophelia Roleplay" className="h-8 w-auto object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.4)]" />
        </div>
        <div className="p-6">
        <h1 className="text-lg font-semibold">Reset Kata Sandi</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Masukkan email akun Anda untuk menghasilkan token reset kata sandi.
        </p>

        {message && (
          <div className="mt-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
            {message}
          </div>
        )}
        {error && (
          <div className="mt-4 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <Input
            label="Email Terdaftar"
            type="email"
            placeholder="email@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? 'Memproses...' : 'Kirim Permintaan Reset'}
          </Button>
        </form>

        <div className="mt-4 flex justify-between text-xs text-[var(--text-secondary)]">
          <Link href="/login" className="hover:underline">Kembali ke Login</Link>
          <Link href="/reset-password" className="hover:underline">Sudah punya token?</Link>
        </div>
        </div>
      </Panel>
    </div>
  );
}
