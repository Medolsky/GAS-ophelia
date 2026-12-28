'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowsClockwise,
  Clock,
  MagnifyingGlass,
  Moon,
  SignIn,
  SquaresFour,
  Sun,
  UsersThree,
} from '@phosphor-icons/react';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { apiFetch, buildQueryString } from '@/lib/api';
import { useAuth, useTheme } from '@/components/providers';
import {
  Button,
  EmptyState,
  ErrorState,
  Panel,
  Select,
  StatusBadge,
  TableSkeleton,
} from '@/components/ui/primitives';

interface PublicGangSummary {
  id: string;
  gangKey: string;
  label: string;
  colorHex: string | null;
  memberCount: number;
  onlineCount: number;
  todayPlaytimeSec: number;
  weeklyPlaytimeSec: number;
  totalPlaytimeSec: number;
}

interface PublicPlayerRow {
  id: string;
  characterName: string;
  gangKey: string;
  gangLabel: string;
  gangColorHex: string | null;
  gradeName: string;
  isOnline: boolean;
  todayPlaytimeSec: number;
  weeklyPlaytimeSec: number;
  monthlyPlaytimeSec: number;
  totalPlaytimeSec: number;
  lastSeenAt: string;
}

interface PublicPlaytimeResponse {
  todayWib: string;
  weekRange: { startDate: string; endDate: string };
  updatedAt: string;
  summary: {
    totalGangs: number;
    totalMembers: number;
    onlineMembers: number;
    totalPlaytimeTodaySec: number;
    totalPlaytimeWeekSec: number;
    totalPlaytimeAllSec: number;
  };
  gangs: PublicGangSummary[];
  players: PublicPlayerRow[];
}

function fmtPlaytime(sec: number): string {
  if (!sec || sec <= 0) return '0m';
  return formatDuration(sec);
}

export function PublicPlaytimeBoard() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [selectedGangKey, setSelectedGangKey] = useState('');
  const [search, setSearch] = useState('');
  const [onlineFilter, setOnlineFilter] = useState('');
  const [sortBy, setSortBy] = useState<'total' | 'week' | 'today' | 'name'>('total');

  const query = useQuery({
    queryKey: ['public', 'playtime', { selectedGangKey, onlineFilter, sortBy }],
    queryFn: async () =>
      (
        await apiFetch<PublicPlaytimeResponse>(
          `/public/playtime${buildQueryString({
            gangKey: selectedGangKey,
            online: onlineFilter,
            sort: sortBy,
          })}`
        )
      ).data,
    refetchInterval: 30_000,
  });

  const data = query.data;

  // Instant client-side search filter so typing feels immediate with zero network lag
  const visiblePlayers = useMemo(() => {
    const list = data?.players ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter(
      (p) =>
        p.characterName.toLowerCase().includes(term) ||
        p.gangLabel.toLowerCase().includes(term) ||
        p.gradeName.toLowerCase().includes(term)
    );
  }, [data?.players, search]);

  const activeGang = useMemo(
    () => data?.gangs.find((g) => g.gangKey === selectedGangKey) ?? null,
    [data?.gangs, selectedGangKey]
  );

  return (
    <div className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Clean Single-Line Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-4 px-4 md:px-8">
          <div className="flex items-center gap-3.5">
            <Link href="/" className="flex items-center gap-3">
              <img
                src="/brand/ophelia-logo.png"
                alt="Ophelia Roleplay"
                className="h-9 w-auto object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] md:h-10"
              />
            </Link>
            <div className="hidden h-5 w-px bg-[var(--border-subtle)] sm:block" />
            <span className="hidden font-mono text-xs text-[var(--text-secondary)] sm:inline">
              LIVE GANG PLAYTIME · WIB
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              aria-label="Muat ulang data playtime"
              title="Muat ulang data"
            >
              <ArrowsClockwise size={16} className={query.isFetching ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleTheme}
              aria-label="Ganti tema tampilan"
              title="Ganti tema"
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </Button>
            {user ? (
              <Link href="/gangs">
                <Button size="sm">
                  <SquaresFour size={15} />
                  Admin Panel
                </Button>
              </Link>
            ) : (
              <Link href="/login">
                <Button variant="secondary" size="sm">
                  <SignIn size={15} />
                  Login Admin
                </Button>
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] space-y-6 px-4 py-6 md:px-8 md:py-8">
        {/* Focused Page Title & Live Summary Strip */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] md:text-3xl">
              {activeGang ? activeGang.label : 'Playtime Anggota Gang'}
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {activeGang
                ? `${activeGang.memberCount} pemegang kunci gang · ${activeGang.onlineCount} sedang online di kota.`
                : 'Pantau playtime harian, mingguan, dan total seluruh anggota gang Ophelia Roleplay secara langsung tanpa login.'}
            </p>
          </div>
          {data && (
            <div className="flex items-center gap-2 font-mono text-xs text-[var(--text-secondary)]">
              <Clock size={14} />
              <span>Terakhir diperbarui: {formatWibDateTime(data.updatedAt)}</span>
            </div>
          )}
        </div>

        {/* Unified Metric Bar */}
        <Panel className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] md:grid-cols-4 md:divide-x md:divide-y-0">
          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Anggota Online / Total</div>
            <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
                {query.isLoading ? '—' : activeGang ? activeGang.onlineCount : data?.summary.onlineMembers ?? 0}
              </span>
              <span className="text-sm text-[var(--text-secondary)]">
                / {query.isLoading ? '—' : activeGang ? activeGang.memberCount : data?.summary.totalMembers ?? 0}
              </span>
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Playtime Hari Ini</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {query.isLoading
                ? '—'
                : fmtPlaytime(
                    activeGang ? activeGang.todayPlaytimeSec : data?.summary.totalPlaytimeTodaySec ?? 0
                  )}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Playtime Minggu Ini</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {query.isLoading
                ? '—'
                : fmtPlaytime(
                    activeGang ? activeGang.weeklyPlaytimeSec : data?.summary.totalPlaytimeWeekSec ?? 0
                  )}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Total Playtime Terakumulasi</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {query.isLoading
                ? '—'
                : fmtPlaytime(
                    activeGang ? activeGang.totalPlaytimeSec : data?.summary.totalPlaytimeAllSec ?? 0
                  )}
            </div>
          </div>
        </Panel>

        {/* Horizontal Gang Filter Strip */}
        {data && data.gangs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedGangKey('')}
              className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                selectedGangKey === ''
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <UsersThree size={14} />
              <span>Semua Gang</span>
              <span className="font-mono opacity-80">{data.summary.totalMembers}</span>
            </button>

            {data.gangs.map((g) => {
              const selected = selectedGangKey === g.gangKey;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedGangKey(selected ? '' : g.gangKey)}
                  className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-sm border border-black/15"
                    style={{ backgroundColor: g.colorHex || '#DC2626' }}
                  />
                  <span>{g.label}</span>
                  <span className="font-mono opacity-75">
                    {g.onlineCount > 0 ? `${g.onlineCount}/` : ''}
                    {g.memberCount}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Search, Status & Sort Controls */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-6">
            <MagnifyingGlass
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
            />
            <input
              type="text"
              placeholder="Cari nama karakter, gang, atau pangkat..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-9 pr-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <Select value={onlineFilter} onChange={(e) => setOnlineFilter(e.target.value)}>
              <option value="">Semua Status</option>
              <option value="true">Online Saja</option>
              <option value="false">Offline Saja</option>
            </Select>
          </div>

          <div className="md:col-span-3">
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'total' | 'week' | 'today' | 'name')}
            >
              <option value="total">Urutkan: Total Playtime</option>
              <option value="week">Urutkan: Playtime Minggu Ini</option>
              <option value="today">Urutkan: Playtime Hari Ini</option>
              <option value="name">Urutkan: Nama A–Z</option>
            </Select>
          </div>
        </div>

        {/* Main Public Playtime Directory Table */}
        {query.error ? (
          <ErrorState
            message={`Gagal memuat data playtime: ${(query.error as Error).message}`}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <Panel>
            {query.isLoading ? (
              <TableSkeleton rows={10} cols={7} />
            ) : visiblePlayers.length === 0 ? (
              <EmptyState
                title="Tidak ada data player yang cocok"
                description={
                  search || selectedGangKey || onlineFilter
                    ? 'Coba hapus filter atau kata kunci pencarian untuk melihat seluruh pemegang kunci gang.'
                    : 'Daftar anggota akan muncul otomatis begitu server FiveM menyinkronkan data gang lewat gas_bridge.'
                }
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-xs text-[var(--text-secondary)]">
                      <tr>
                        <th className="w-12 px-4 py-3 font-medium">#</th>
                        <th className="px-4 py-3 font-medium">Nama Karakter</th>
                        <th className="px-4 py-3 font-medium">Gang & Pangkat</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 text-right font-medium">Hari Ini</th>
                        <th className="px-4 py-3 text-right font-medium">Minggu Ini</th>
                        <th className="px-4 py-3 text-right font-medium">Total Playtime</th>
                        <th className="px-4 py-3 text-right font-medium">Terakhir Online</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {visiblePlayers.map((p, index) => (
                        <tr key={`${p.gangKey}:${p.id}`} className="hover:bg-[var(--bg-elevated)]/40">
                          <td className="px-4 py-3 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                            {String(index + 1).padStart(2, '0')}
                          </td>
                          <td className="px-4 py-3 font-medium text-[var(--text-primary)]">
                            {p.characterName}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                              <span
                                className="h-2 w-2 shrink-0 rounded-sm"
                                style={{ backgroundColor: p.gangColorHex || '#DC2626' }}
                              />
                              <span>{p.gangLabel}</span>
                            </div>
                            <div className="mt-0.5 text-[var(--text-secondary)]">{p.gradeName}</div>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge tone={p.isOnline ? 'present' : 'neutral'} liveDot={p.isOnline}>
                              {p.isOnline ? 'Online' : 'Offline'}
                            </StatusBadge>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            {fmtPlaytime(p.todayPlaytimeSec)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            {fmtPlaytime(p.weeklyPlaytimeSec)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                            {fmtPlaytime(p.totalPlaytimeSec)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                            {formatWibDateTime(p.lastSeenAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                  <span>
                    Menampilkan <strong className="text-[var(--text-primary)]">{visiblePlayers.length}</strong> anggota
                    {activeGang ? ` di ${activeGang.label}` : ' dari seluruh gang'}
                  </span>
                  <span className="font-mono">Auto-refresh tiap 30 detik · Zona WIB (UTC+7)</span>
                </div>
              </>
            )}
          </Panel>
        )}
      </main>
    </div>
  );
}
