'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiFetch, ApiClientError } from '@/lib/api';
import { Button, Input, Panel } from '@/components/ui/primitives';

export default function ResetPasswordPage() {
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch('/auth/password/reset', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Gagal memperbarui kata sandi.');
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
        <h1 className="text-lg font-semibold">Tetapkan Kata Sandi Baru</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Masukkan token reset dan kata sandi baru minimal 8 karakter.
        </p>

        {done ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
              Kata sandi berhasil diperbarui. Seluruh sesi lama telah dicabut.
            </div>
            <Link href="/login">
              <Button className="w-full">Lanjut ke Halaman Login</Button>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error && (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
                {error}
              </div>
            )}
            <Input
              label="Token Reset"
              placeholder="Tempel token reset di sini"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
            <Input
              label="Kata Sandi Baru"
              type="password"
              minLength={8}
              placeholder="Minimal 8 karakter"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? 'Menyimpan...' : 'Simpan Kata Sandi'}
            </Button>
          </form>
        )}
        </div>
      </Panel>
    </div>
  );
}
