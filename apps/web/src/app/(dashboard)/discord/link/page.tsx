'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, Panel, StatusBadge } from '@/components/ui/primitives';

function DiscordLinkResultInner() {
  const sp = useSearchParams();
  const status = sp.get('status');
  const reason = sp.get('reason');
  const ok = status === 'success';

  return (
    <div className="mx-auto max-w-lg py-12">
      <Panel className="p-6 space-y-4">
        <StatusBadge tone={ok ? 'present' : 'critical'}>
          {ok ? 'Verifikasi OAuth2 Berhasil' : 'Verifikasi Gagal'}
        </StatusBadge>
        <h1 className="text-lg font-semibold">
          {ok ? 'Akun Discord berhasil terhubung ke GAS' : 'Gagal menghubungkan akun Discord'}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">
          {ok
            ? 'Anda sekarang dapat menjalankan slash command Discord Bot (/gas-my-attendance, /gas-my-playtime, dll.) sesuai hak akses akun Anda.'
            : `Alasan: ${reason ?? 'Terjadi kesalahan validasi state OAuth2.'}`}
        </p>
        <Link href="/discord">
          <Button>Kembali ke Discord Integration</Button>
        </Link>
      </Panel>
    </div>
  );
}

export default function DiscordLinkResultPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-[var(--text-secondary)]">Memeriksa status linking...</div>}>
      <DiscordLinkResultInner />
    </Suspense>
  );
}
