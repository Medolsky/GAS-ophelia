'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Check, CheckCircle, SquaresFour, Sun, X } from '@phosphor-icons/react';
import { formatDuration, formatWibDateTime, PERMISSIONS, WIB_OFFSET_MS } from '@gas/shared';
import { apiFetch, buildQueryString } from '@/lib/api';
import { useAuth, useTheme } from '@/components/providers';
import {
  PlaytimeResetModal,
  type PlaytimeResetResult,
} from '@/components/playtime/playtime-reset-modal';
import { ErrorState } from '@/components/ui/primitives';

interface ActiveResetsSummary {
  weeklyResetAt: string | null;
  monthlyResetAt: string | null;
  allTimeResetAt: string | null;
}

interface PublicGangSummary {
  id: string;
  gangKey: string;
  label: string;
  colorHex: string | null;
  memberCount: number;
  onlineCount: number;
  todayPlaytimeSec: number;
  weeklyPlaytimeSec: number;
  monthlyPlaytimeSec: number;
  monthlyTargetHours?: number;
  monthlyTargetSec?: number;
  monthlyProgressPct?: number;
  totalPlaytimeSec: number;
  activeResets?: ActiveResetsSummary;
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
  monthRange?: { startDate: string; endDate: string };
  updatedAt: string;
  attendanceWindow?: {
    startHour: number;
    endHour: number;
    label: string;
    isActiveNow: boolean;
  };
  discordSchedule?: {
    intervalHours: number;
    hoursWib: number[];
    nextSlot: { hourWib: number; label: string; isoUtc: string };
  };
  resetInfo?: {
    global: ActiveResetsSummary;
    byGangKey: Record<string, ActiveResetsSummary>;
  };
  summary: {
    totalGangs: number;
    totalMembers: number;
    onlineMembers: number;
    totalPlaytimeTodaySec: number;
    totalPlaytimeWeekSec: number;
    totalPlaytimeMonthSec: number;
    avgMonthlyPlaytimePerGangSec?: number;
    monthlyTargetHoursPerGang?: number;
    totalPlaytimeAllSec: number;
  };
  gangs: PublicGangSummary[];
  players: PublicPlayerRow[];
}

type SortOption = 'total' | 'month' | 'week' | 'today' | 'name';

function fmtPlaytime(sec: number): string {
  if (!sec || sec <= 0) return '0m';
  return formatDuration(sec);
}

function formatWibClock(date: Date | string | null | undefined): string {
  const d = date ? (typeof date === 'string' ? new Date(date) : date) : new Date();
  if (Number.isNaN(d.getTime())) return '--:-- WIB';
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} WIB`;
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function PublicPlaytimeBoard() {
  const { user, hasPermission } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const canResetPlaytime = Boolean(user && hasPermission(PERMISSIONS.SETTINGS_WRITE));

  const [selectedGangKey, setSelectedGangKey] = useState('');
  const [gangDropdownOpen, setGangDropdownOpen] = useState(false);
  const [gangSearch, setGangSearch] = useState('');
  const [search, setSearch] = useState('');
  const [onlineFilter, setOnlineFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('total');
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [clockWib, setClockWib] = useState<string>('--:-- WIB');

  const gangDropdownRef = useRef<HTMLDivElement>(null);
  const gangSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const tick = () => setClockWib(formatWibClock(new Date()));
    tick();
    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!gangDropdownOpen) {
      setGangSearch('');
      return;
    }
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      window.setTimeout(() => gangSearchInputRef.current?.focus(), 0);
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (gangDropdownRef.current && !gangDropdownRef.current.contains(e.target as Node)) {
        setGangDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setGangDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [gangDropdownOpen]);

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
    retry: 1,
    refetchInterval: (q) => (q.state.status === 'error' ? false : 30_000),
  });

  const data = query.data;

  // Sort gang list so active / populated gangs surface first
  const orderedGangs = useMemo(() => {
    const list = [...(data?.gangs ?? [])];
    list.sort((a, b) => {
      if (b.onlineCount !== a.onlineCount) return b.onlineCount - a.onlineCount;
      if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
      return a.label.localeCompare(b.label, 'id');
    });
    return list;
  }, [data?.gangs]);

  const filteredDropdownGangs = useMemo(() => {
    const term = gangSearch.trim().toLowerCase();
    if (!term) return orderedGangs;
    return orderedGangs.filter(
      (g) => g.label.toLowerCase().includes(term) || g.gangKey.toLowerCase().includes(term)
    );
  }, [orderedGangs, gangSearch]);

  const onlineGangCount = useMemo(
    () => orderedGangs.filter((g) => g.onlineCount > 0).length,
    [orderedGangs]
  );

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

  const activeResets: ActiveResetsSummary | undefined = activeGang
    ? activeGang.activeResets ?? data?.resetInfo?.byGangKey?.[activeGang.gangKey]
    : data?.resetInfo?.global;

  const targetHours =
    activeGang?.monthlyTargetHours ?? data?.summary.monthlyTargetHoursPerGang ?? 1200;

  const monthlyPctRaw = useMemo(() => {
    if (!data) return 0;
    if (activeGang) {
      const targetSec = activeGang.monthlyTargetSec ?? targetHours * 3600;
      if (targetSec > 0) return (activeGang.monthlyPlaytimeSec / targetSec) * 100;
      return activeGang.monthlyProgressPct ?? 0;
    }
    const avgSec = data.summary.avgMonthlyPlaytimePerGangSec ?? 0;
    const targetSec = targetHours * 3600;
    return targetSec > 0 ? (avgSec / targetSec) * 100 : 0;
  }, [activeGang, data, targetHours]);

  const monthlyPctLabel = `${Number(monthlyPctRaw.toFixed(1))}%`;
  const monthlyBarWidth =
    monthlyPctRaw <= 0 ? 0 : Math.min(100, Math.max(1.5, monthlyPctRaw));

  const totalScopeMembers = activeGang
    ? activeGang.memberCount
    : data?.summary.totalMembers ?? 0;

  const handleResetSuccess = (res: PlaytimeResetResult) => {
    setResetNotice(
      `Playtime ${res.periodLabel} untuk ${res.gangLabel} berhasil direset pada ${formatWibDateTime(res.resetAt)}.`
    );
    void query.refetch();
  };

  // In light mode, darken light-stroked monochrome Figma icons so button icons retain crisp contrast
  const monoIconClass = theme === 'light' ? 'brightness-0 opacity-75' : '';

  const renderSortHeader = (label: string, key: SortOption) => {
    const isActive = sortBy === key;
    return (
      <button
        type="button"
        onClick={() => setSortBy(key)}
        className={`inline-flex items-center justify-end gap-[5px] font-bold transition-colors cursor-pointer ${
          isActive
            ? 'text-[var(--bs-sort-active)]'
            : 'text-[var(--bs-thead-text)] hover:text-[var(--bs-text-primary)]'
        }`}
      >
        <span>{label}</span>
        {isActive && (
          <img
            src="/figma/badside/icon-sort-desc.svg"
            alt=""
            width={12}
            height={12}
            className="size-[12px] shrink-0"
          />
        )}
      </button>
    );
  };

  return (
    <div className="badside-board min-h-[100dvh] bg-[var(--bs-canvas)] text-[var(--bs-text-primary)]">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--bs-nav-border)] bg-[var(--bs-nav-bg)]">
        <div className="mx-auto max-w-[1440px] px-4 py-[13px] md:px-6 lg:px-[36px]">
          <div className="flex items-center justify-between gap-3">
            {/* Brand & Live WIB Clock */}
            <div className="flex min-w-0 items-center gap-[13px]">
              <Link
                href="/"
                className="flex shrink-0 items-center transition-opacity hover:opacity-90"
                aria-label="Ophelia Roleplay Beranda"
              >
                <img
                  src="/brand/ophelia-logo.png"
                  alt="Ophelia Roleplay"
                  className="h-[30px] w-auto object-contain drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)] sm:h-[36px]"
                />
              </Link>

              <div className="hidden h-[28px] w-px shrink-0 bg-[var(--bs-nav-border)] sm:block" />

              <div className="flex min-w-0 flex-col gap-[4px]">
                <span className="truncate text-[11px] font-bold leading-none tracking-[1.1px] text-[var(--bs-text-primary)]">
                  LIVE GANG PLAYTIME
                </span>
                <div className="flex items-center gap-[6px]">
                  <span className="size-[5px] shrink-0 rounded-full bg-[#23d6a0]" />
                  <span className="text-[11px] font-semibold leading-none text-[var(--bs-text-secondary)] tabular-nums">
                    {clockWib}
                  </span>
                </div>
              </div>
            </div>

            {/* Desktop & Tablet Actions */}
            <div className="flex shrink-0 items-center gap-[8px]">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Ganti tema tampilan"
                title={theme === 'dark' ? 'Beralih ke mode terang' : 'Beralih ke mode gelap'}
                className="flex h-[35px] w-[37px] items-center justify-center rounded-[8px] border border-[var(--bs-btn-border)] bg-[var(--bs-btn-bg)] transition-[background-color,transform] duration-150 hover:bg-[var(--bs-btn-hover)] active:scale-[0.98] cursor-pointer"
              >
                {theme === 'dark' ? (
                  <img
                    src="/figma/badside/icon-tema.svg"
                    alt=""
                    width={15}
                    height={15}
                    className="size-[15px]"
                  />
                ) : (
                  <Sun size={15} className="text-[var(--bs-text-primary)]" />
                )}
              </button>

              <div className="hidden items-center gap-[8px] md:flex">
                <button
                  type="button"
                  onClick={() => void query.refetch()}
                  disabled={query.isFetching}
                  title="Muat ulang data playtime"
                  className="inline-flex h-[35px] items-center justify-center gap-[7px] rounded-[8px] border border-[var(--bs-btn-border)] bg-[var(--bs-btn-bg)] px-[11px] text-[12px] font-semibold text-[var(--bs-text-primary)] whitespace-nowrap transition-[background-color,transform] duration-150 hover:bg-[var(--bs-btn-hover)] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                >
                  <img
                    src="/figma/badside/icon-refresh.svg"
                    alt=""
                    width={15}
                    height={15}
                    className={`size-[15px] shrink-0 ${monoIconClass} ${query.isFetching ? 'animate-spin' : ''}`}
                  />
                  <span>Refresh</span>
                </button>

                {canResetPlaytime && (
                  <button
                    type="button"
                    onClick={() => setResetModalOpen(true)}
                    title="Reset playtime mingguan, bulanan, atau all time dengan password"
                    className="inline-flex h-[35px] items-center justify-center gap-[7px] rounded-[8px] border border-[var(--bs-btn-border)] bg-[var(--bs-btn-bg)] px-[11px] text-[12px] font-semibold text-[var(--bs-text-primary)] whitespace-nowrap transition-[background-color,transform] duration-150 hover:bg-[var(--bs-btn-hover)] active:scale-[0.98] cursor-pointer"
                  >
                    <img
                      src="/figma/badside/icon-reset.svg"
                      alt=""
                      width={15}
                      height={15}
                      className={`size-[15px] shrink-0 ${monoIconClass}`}
                    />
                    <span>Reset Playtime</span>
                  </button>
                )}

                {user ? (
                  <Link
                    href="/gangs"
                    className="inline-flex h-[35px] items-center justify-center gap-[7px] rounded-[8px] border border-[var(--bs-admin-border)] bg-[var(--bs-admin-bg)] px-[11px] text-[12px] font-semibold text-[#f5f5f7] whitespace-nowrap transition-[background-color,transform] duration-150 hover:bg-[var(--bs-admin-hover)] active:scale-[0.98]"
                  >
                    <SquaresFour size={15} weight="bold" />
                    <span>Admin Panel</span>
                  </Link>
                ) : (
                  <Link
                    href="/login"
                    className="inline-flex h-[35px] items-center justify-center gap-[7px] rounded-[8px] border border-[var(--bs-admin-border)] bg-[var(--bs-admin-bg)] px-[11px] text-[12px] font-semibold text-[#f5f5f7] whitespace-nowrap transition-[background-color,transform] duration-150 hover:bg-[var(--bs-admin-hover)] active:scale-[0.98]"
                  >
                    <img
                      src="/figma/badside/icon-login.svg"
                      alt=""
                      width={15}
                      height={15}
                      className="size-[15px] shrink-0"
                    />
                    <span>Login Admin</span>
                  </Link>
                )}
              </div>
            </div>
          </div>

          {/* Mobile Secondary Action Row (matches Figma Mobile 420px) */}
          <div className={`mt-3 grid gap-[8px] md:hidden ${canResetPlaytime ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <button
              type="button"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="inline-flex h-[35px] items-center justify-center gap-[6px] rounded-[8px] border border-[var(--bs-btn-border)] bg-[var(--bs-btn-bg)] px-2 text-[11.5px] font-semibold text-[var(--bs-text-primary)] whitespace-nowrap transition-[background-color,transform] hover:bg-[var(--bs-btn-hover)] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              <img
                src="/figma/badside/icon-refresh.svg"
                alt=""
                width={15}
                height={15}
                className={`size-[15px] shrink-0 ${monoIconClass} ${query.isFetching ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>

            {canResetPlaytime && (
              <button
                type="button"
                onClick={() => setResetModalOpen(true)}
                className="inline-flex h-[35px] items-center justify-center gap-[6px] rounded-[8px] border border-[var(--bs-btn-border)] bg-[var(--bs-btn-bg)] px-2 text-[11.5px] font-semibold text-[var(--bs-text-primary)] whitespace-nowrap transition-[background-color,transform] hover:bg-[var(--bs-btn-hover)] active:scale-[0.98] cursor-pointer"
              >
                <img
                  src="/figma/badside/icon-reset.svg"
                  alt=""
                  width={15}
                  height={15}
                  className={`size-[15px] shrink-0 ${monoIconClass}`}
                />
                <span className="truncate">Reset Playtime</span>
              </button>
            )}

            {user ? (
              <Link
                href="/gangs"
                className="inline-flex h-[35px] items-center justify-center gap-[6px] rounded-[8px] border border-[var(--bs-admin-border)] bg-[var(--bs-admin-bg)] px-2 text-[11.5px] font-semibold text-[#f5f5f7] whitespace-nowrap transition-[background-color,transform] hover:bg-[var(--bs-admin-hover)] active:scale-[0.98]"
              >
                <SquaresFour size={14} weight="bold" />
                <span>Admin</span>
              </Link>
            ) : (
              <Link
                href="/login"
                className="inline-flex h-[35px] items-center justify-center gap-[6px] rounded-[8px] border border-[var(--bs-admin-border)] bg-[var(--bs-admin-bg)] px-2 text-[11.5px] font-semibold text-[#f5f5f7] whitespace-nowrap transition-[background-color,transform] hover:bg-[var(--bs-admin-hover)] active:scale-[0.98]"
              >
                <img
                  src="/figma/badside/icon-login.svg"
                  alt=""
                  width={15}
                  height={15}
                  className="size-[15px] shrink-0"
                />
                <span>Login Admin</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex max-w-[1440px] flex-col gap-[22px] px-4 pb-[32px] pt-[24px] md:px-6 lg:px-[36px]">
        {/* Gang Overview Hero Banner */}
        <section className="relative overflow-hidden rounded-[16px] border border-[var(--bs-hero-border)] bg-gradient-to-r from-[var(--bs-hero-from)] via-[var(--bs-hero-via)] via-[47%] to-[var(--bs-hero-to)] px-5 py-5 md:px-[26px] md:py-[22px]">
          <img
            src="/figma/badside/telemetry-grid.svg"
            alt=""
            width={430}
            height={166}
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-0 h-[166px] w-[430px] max-w-none select-none opacity-80 sm:opacity-100"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-4 top-4 flex items-center justify-center sm:right-9 sm:top-1/2 sm:-translate-y-1/2 lg:right-14"
          >
            <img
              src="/brand/ophelia-mark.png"
              alt=""
              className="h-auto w-[74px] select-none object-contain opacity-90 drop-shadow-[0_6px_22px_rgba(220,38,56,0.38)] sm:w-[116px] lg:w-[144px]"
            />
          </div>

          <div className="relative z-10 flex flex-col gap-[13px] pr-[88px] sm:pr-[150px] lg:pr-[200px]">
            <div className="flex flex-col gap-[4px]">
              <div className="flex items-center gap-[7px]">
                <span
                  className="size-[7px] shrink-0 rounded-full"
                  style={{ backgroundColor: activeGang?.colorHex || '#ff5a6c' }}
                />
                <span className="text-[10px] font-bold leading-none tracking-[1.95px] text-[#ff9ca7] uppercase">
                  {activeGang ? 'GANG OVERVIEW' : 'OPHELIA BADSIDE OVERVIEW'}
                </span>
              </div>

              <h1 className="text-[32px] font-black leading-[1.08] tracking-[-1.2px] text-[#f5f5f7] sm:text-[42px] lg:text-[48px] lg:tracking-[-1.35px]">
                {activeGang ? activeGang.label : 'SEMUA GANG'}
              </h1>

              <p className="text-[13px] font-medium leading-snug text-[#d6bfc9]">
                {query.isLoading
                  ? 'Menghubungkan data live gang Ophelia Roleplay...'
                  : activeGang
                    ? `${activeGang.memberCount} pemegang kunci gang · ${activeGang.onlineCount} sedang online di kota.`
                    : `${data?.summary.totalMembers ?? 0} pemegang kunci dari ${data?.summary.totalGangs ?? 0} gang · ${data?.summary.onlineMembers ?? 0} sedang online di kota.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-[14px] gap-y-2">
              <div className="inline-flex items-center gap-[6px] rounded-[5px] bg-[#13302c] px-[8px] py-[5px]">
                <img
                  src="/figma/badside/icon-attendance.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="size-[13px] shrink-0"
                />
                <span className="text-[10.5px] font-semibold leading-none text-[#57e3b8]">
                  Absensi: {data?.attendanceWindow?.label ?? '19:00 – 02:00 WIB'}
                </span>
              </div>

              <div className="inline-flex items-center gap-[6px] py-[4px]">
                <img
                  src="/figma/badside/icon-clock.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="size-[13px] shrink-0"
                />
                <span className="text-[10.5px] font-medium leading-none text-[#cdbac4] tabular-nums">
                  Update: {data ? formatWibDateTime(data.updatedAt) : '—'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Playtime Reset Confirmation Notice */}
        {resetNotice && (
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[#23d6a0]/35 bg-[#13302c] px-4 py-2.5 text-xs text-[#57e3b8]">
            <div className="flex items-center gap-2">
              <CheckCircle size={16} weight="fill" className="shrink-0" />
              <span>{resetNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setResetNotice(null)}
              className="font-semibold opacity-80 hover:opacity-100 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Section 01: Ringkasan Playtime */}
        <section className="flex flex-col gap-[11px]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-[8px]">
              <span className="font-badside-mono inline-flex items-center rounded-[5px] bg-[var(--bs-index-bg)] px-[6px] py-[4px] text-[10px] font-semibold leading-none text-[var(--bs-index-text)]">
                01
              </span>
              <h2 className="text-[16px] font-bold leading-tight text-[var(--bs-text-primary)]">
                Ringkasan Playtime
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-[12px] md:grid-cols-6 lg:grid-cols-5">
            {/* Card 1: Anggota Online / Total */}
            <div className="order-1 col-span-1 flex min-h-[120px] flex-col gap-[5px] rounded-[12px] border border-[var(--bs-card-border)] bg-gradient-to-b from-[var(--bs-card-from)] to-[var(--bs-card-to)] px-[14px] py-[11px] md:col-span-2 lg:order-1 lg:col-span-1">
              <div className="flex items-center justify-between">
                <div className="flex size-[27px] items-center justify-center rounded-[7px] bg-[#23d6a0]/11">
                  <img
                    src="/figma/badside/icon-status.svg"
                    alt=""
                    width={15}
                    height={15}
                    className="size-[15px]"
                  />
                </div>
                <span className="text-[9px] font-bold tracking-[0.75px] text-[var(--bs-emerald)]">
                  STATUS
                </span>
              </div>
              <span className="mt-0.5 text-[11px] font-semibold text-[var(--bs-text-secondary)]">
                Anggota Online / Total
              </span>
              <div className="font-badside-mono mt-auto flex items-baseline gap-[6px] tabular-nums">
                <span className="text-[23px] font-semibold leading-none tracking-[-0.75px] text-[var(--bs-emerald)]">
                  {query.isLoading
                    ? '—'
                    : activeGang
                      ? activeGang.onlineCount
                      : data?.summary.onlineMembers ?? 0}
                </span>
                <span className="text-[12px] font-medium text-[var(--bs-text-secondary)]">
                  / {query.isLoading ? '—' : totalScopeMembers}
                </span>
              </div>
            </div>

            {/* Card 2: Playtime Hari Ini */}
            <div className="order-2 col-span-1 flex min-h-[120px] flex-col gap-[5px] rounded-[12px] border border-[var(--bs-card-border)] bg-gradient-to-b from-[var(--bs-card-from)] to-[var(--bs-card-to)] px-[14px] py-[11px] md:col-span-2 lg:order-2 lg:col-span-1">
              <div className="flex items-center justify-between">
                <div className="flex size-[27px] items-center justify-center rounded-[7px] bg-[#ff8592]/11">
                  <img
                    src="/figma/badside/icon-today.svg"
                    alt=""
                    width={15}
                    height={15}
                    className="size-[15px]"
                  />
                </div>
                <span className="text-[9px] font-bold tracking-[0.75px] text-[var(--bs-rose-accent)]">
                  HARI INI
                </span>
              </div>
              <span className="mt-0.5 text-[11px] font-semibold text-[var(--bs-text-secondary)]">
                Playtime Hari Ini
              </span>
              <div className="font-badside-mono mt-auto text-[23px] font-semibold leading-none tracking-[-0.75px] text-[var(--bs-text-primary)] tabular-nums">
                {query.isLoading
                  ? '—'
                  : fmtPlaytime(
                      activeGang
                        ? activeGang.todayPlaytimeSec
                        : data?.summary.totalPlaytimeTodaySec ?? 0
                    )}
              </div>
            </div>

            {/* Card 3: Playtime Minggu Ini */}
            <div className="order-3 col-span-1 flex min-h-[120px] flex-col gap-[5px] rounded-[12px] border border-[var(--bs-card-border)] bg-gradient-to-b from-[var(--bs-card-from)] to-[var(--bs-card-to)] px-[14px] py-[11px] md:col-span-2 lg:order-3 lg:col-span-1">
              <div className="flex items-center justify-between">
                <div className="flex size-[27px] items-center justify-center rounded-[7px] bg-[#b5a3f2]/11">
                  <img
                    src="/figma/badside/icon-week.svg"
                    alt=""
                    width={15}
                    height={15}
                    className="size-[15px]"
                  />
                </div>
                <span className="text-[9px] font-bold tracking-[0.75px] text-[var(--bs-violet-accent)]">
                  MINGGU
                </span>
              </div>
              <span className="mt-0.5 text-[11px] font-semibold text-[var(--bs-text-secondary)]">
                Playtime Minggu Ini
              </span>
              <div className="font-badside-mono mt-auto text-[23px] font-semibold leading-none tracking-[-0.75px] text-[var(--bs-text-primary)] tabular-nums">
                {query.isLoading
                  ? '—'
                  : fmtPlaytime(
                      activeGang
                        ? activeGang.weeklyPlaytimeSec
                        : data?.summary.totalPlaytimeWeekSec ?? 0
                    )}
              </div>
              {activeResets?.weeklyResetAt && (
                <div className="font-badside-mono truncate text-[9.5px] text-[var(--bs-text-secondary)]">
                  Reset: {formatWibDateTime(activeResets.weeklyResetAt)}
                </div>
              )}
            </div>

            {/* Card 4: Playtime Bulan Ini (Target Card — full width row 3 on Mobile, 3/6 on Tablet, 4/5 on Desktop) */}
            <div className="order-5 col-span-2 flex min-h-[120px] flex-col gap-[5px] rounded-[12px] border border-[var(--bs-target-border)] bg-gradient-to-b from-[var(--bs-target-from)] to-[var(--bs-target-to)] px-[14px] py-[11px] md:order-4 md:col-span-3 lg:order-4 lg:col-span-1">
              <div className="flex items-center justify-between">
                <div className="flex size-[27px] items-center justify-center rounded-[7px] bg-[#d6ac65]/11">
                  <img
                    src="/figma/badside/icon-target.svg"
                    alt=""
                    width={15}
                    height={15}
                    className="size-[15px]"
                  />
                </div>
                <span className="text-[9px] font-bold tracking-[0.75px] text-[var(--bs-gold-accent)]">
                  TARGET
                </span>
              </div>
              <span className="mt-0.5 text-[11px] font-semibold text-[var(--bs-text-secondary)]">
                Playtime Bulan Ini
              </span>
              <div className="font-badside-mono text-[23px] font-semibold leading-none tracking-[-0.75px] text-[var(--bs-text-primary)] tabular-nums">
                {query.isLoading
                  ? '—'
                  : fmtPlaytime(
                      activeGang
                        ? activeGang.monthlyPlaytimeSec
                        : data?.summary.totalPlaytimeMonthSec ?? 0
                    )}
              </div>
              <div className="mt-auto space-y-[5px] pt-1">
                <div className="h-[4px] w-full overflow-hidden rounded-[2px] bg-[var(--bs-target-track)]">
                  <div
                    className="h-full rounded-[2px] bg-[var(--bs-target-fill)] transition-[width] duration-300"
                    style={{ width: `${monthlyBarWidth}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[9.5px] leading-none">
                  <span className="font-badside-mono font-semibold text-[var(--bs-gold-accent)] tabular-nums">
                    {query.isLoading ? '—' : monthlyPctLabel}
                  </span>
                  <span className="truncate font-medium text-[var(--bs-text-secondary)] tabular-nums">
                    {activeGang
                      ? `Target: ${targetHours.toLocaleString('id-ID')} jam/bulan`
                      : `AVG ${fmtPlaytime(data?.summary.avgMonthlyPlaytimePerGangSec ?? 0)} / ${targetHours.toLocaleString('id-ID')}j`}
                  </span>
                </div>
                {activeResets?.monthlyResetAt && (
                  <div className="font-badside-mono truncate text-[9px] text-[var(--bs-text-secondary)]">
                    Reset: {formatWibDateTime(activeResets.monthlyResetAt)}
                  </div>
                )}
              </div>
            </div>

            {/* Card 5: All Time Playtime */}
            <div className="order-4 col-span-1 flex min-h-[120px] flex-col gap-[5px] rounded-[12px] border border-[var(--bs-card-border)] bg-gradient-to-b from-[var(--bs-card-from)] to-[var(--bs-card-to)] px-[14px] py-[11px] md:order-5 md:col-span-3 lg:order-5 lg:col-span-1">
              <div className="flex items-center justify-between">
                <div className="flex size-[27px] items-center justify-center rounded-[7px] bg-[#87add8]/11">
                  <img
                    src="/figma/badside/icon-alltime.svg"
                    alt=""
                    width={15}
                    height={15}
                    className="size-[15px]"
                  />
                </div>
                <span className="text-[9px] font-bold tracking-[0.75px] text-[var(--bs-sky-accent)]">
                  ALL TIME
                </span>
              </div>
              <span className="mt-0.5 text-[11px] font-semibold text-[var(--bs-text-secondary)]">
                All Time Playtime
              </span>
              <div className="font-badside-mono mt-auto text-[23px] font-semibold leading-none tracking-[-0.75px] text-[var(--bs-text-primary)] tabular-nums">
                {query.isLoading
                  ? '—'
                  : fmtPlaytime(
                      activeGang
                        ? activeGang.totalPlaytimeSec
                        : data?.summary.totalPlaytimeAllSec ?? 0
                    )}
              </div>
              {activeResets?.allTimeResetAt && (
                <div className="font-badside-mono truncate text-[9.5px] text-[var(--bs-text-secondary)]">
                  Reset: {formatWibDateTime(activeResets.allTimeResetAt)}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 02: Pilih Gang (Searchable Dropdown) */}
        <section className="flex flex-col gap-[10px]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-[8px]">
              <span className="font-badside-mono inline-flex items-center rounded-[5px] bg-[var(--bs-index-bg)] px-[6px] py-[4px] text-[10px] font-semibold leading-none text-[var(--bs-index-text)]">
                02
              </span>
              <h2 className="text-[16px] font-bold leading-tight text-[var(--bs-text-primary)]">
                Pilih Gang
              </h2>
            </div>

            <span className="font-badside-mono text-[10px] font-semibold tracking-[0.5px] text-[var(--bs-text-secondary)] uppercase tabular-nums">
              {orderedGangs.length} GANG · {onlineGangCount} AKTIF ONLINE
            </span>
          </div>

          {query.isLoading ? (
            <div className="h-[44px] w-full max-w-[440px] animate-pulse rounded-[10px] border border-[var(--bs-chip-border)] bg-[var(--bs-chip-bg)]" />
          ) : (
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div ref={gangDropdownRef} className="relative w-full sm:max-w-[440px]">
                <button
                  type="button"
                  onClick={() => setGangDropdownOpen((v) => !v)}
                  aria-haspopup="listbox"
                  aria-expanded={gangDropdownOpen}
                  aria-label="Pilih gang yang ingin dipantau"
                  className={`flex h-[44px] w-full items-center justify-between gap-3 rounded-[10px] border px-3.5 text-left transition-[background-color,border-color] duration-150 cursor-pointer ${
                    gangDropdownOpen || activeGang
                      ? 'border-[var(--bs-chip-active-border)] bg-[var(--bs-chip-bg)]'
                      : 'border-[var(--bs-chip-border)] bg-[var(--bs-chip-bg)] hover:bg-[var(--bs-chip-hover)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {activeGang ? (
                      <span
                        className="size-[9px] shrink-0 rounded-[3px]"
                        style={{ backgroundColor: activeGang.colorHex || '#ff6979' }}
                      />
                    ) : (
                      <img
                        src="/figma/badside/icon-allgangs.svg"
                        alt=""
                        width={13}
                        height={13}
                        className={`size-[13px] shrink-0 ${monoIconClass}`}
                      />
                    )}
                    <span className="truncate text-[13px] font-bold text-[var(--bs-text-primary)]">
                      {activeGang ? activeGang.label : 'Semua Gang'}
                    </span>
                    <span className="font-badside-mono inline-flex shrink-0 items-center rounded-[4px] bg-[var(--bs-chip-count-bg)] px-[6px] py-[3px] text-[10.5px] leading-none text-[var(--bs-chip-count-text)] tabular-nums">
                      {activeGang ? (
                        activeGang.onlineCount > 0 ? (
                          <>
                            <span className="font-semibold text-[var(--bs-emerald)]">
                              {activeGang.onlineCount}
                            </span>
                            <span className="font-medium">/{activeGang.memberCount}</span>
                          </>
                        ) : (
                          <span className="font-medium">{activeGang.memberCount} anggota</span>
                        )
                      ) : (data?.summary.onlineMembers ?? 0) > 0 ? (
                        <>
                          <span className="font-semibold text-[var(--bs-emerald)]">
                            {data?.summary.onlineMembers ?? 0}
                          </span>
                          <span className="font-medium">/{data?.summary.totalMembers ?? 0}</span>
                        </>
                      ) : (
                        <span className="font-medium">
                          {data?.summary.totalMembers ?? 0} anggota
                        </span>
                      )}
                    </span>
                  </div>

                  <img
                    src="/figma/badside/icon-chevron.svg"
                    alt=""
                    width={13}
                    height={13}
                    className={`size-[13px] shrink-0 transition-transform duration-150 ${monoIconClass} ${
                      gangDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {gangDropdownOpen && (
                  <div
                    role="listbox"
                    aria-label="Daftar gang"
                    className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-[12px] border border-[var(--bs-panel-border)] bg-[var(--bs-panel-bg)] shadow-[0_18px_40px_rgba(0,0,0,0.5)]"
                  >
                    {/* Quick Search inside Dropdown */}
                    <div className="border-b border-[var(--bs-row-border)] bg-[var(--bs-toolbar-bg)] p-2">
                      <div className="relative">
                        <img
                          src="/figma/badside/icon-search.svg"
                          alt=""
                          width={15}
                          height={15}
                          className={`pointer-events-none absolute left-2.5 top-1/2 size-[15px] -translate-y-1/2 ${monoIconClass}`}
                        />
                        <input
                          ref={gangSearchInputRef}
                          type="text"
                          value={gangSearch}
                          onChange={(e) => setGangSearch(e.target.value)}
                          placeholder="Cari nama gang..."
                          className="h-[34px] w-full rounded-[7px] border border-[var(--bs-panel-border)] bg-[var(--bs-input-bg)] pl-[32px] pr-8 text-[12px] font-medium text-[var(--bs-text-primary)] placeholder:text-[var(--bs-text-muted)] focus:border-[#f55365] focus:outline-none"
                        />
                        {gangSearch && (
                          <button
                            type="button"
                            onClick={() => setGangSearch('')}
                            aria-label="Hapus pencarian gang"
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--bs-text-muted)] hover:text-[var(--bs-text-primary)] cursor-pointer"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Options List */}
                    <div className="max-h-[300px] overflow-y-auto p-1.5">
                      {(!gangSearch.trim() ||
                        'semua gang'.includes(gangSearch.trim().toLowerCase())) && (
                        <button
                          type="button"
                          role="option"
                          aria-selected={selectedGangKey === ''}
                          onClick={() => {
                            setSelectedGangKey('');
                            setGangDropdownOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12px] transition-colors cursor-pointer ${
                            selectedGangKey === ''
                              ? 'bg-[var(--bs-chip-active-bg)] font-bold text-[#f5f5f7]'
                              : 'font-semibold text-[var(--bs-text-primary)] hover:bg-[var(--bs-row-hover)]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <img
                              src="/figma/badside/icon-allgangs.svg"
                              alt=""
                              width={13}
                              height={13}
                              className={`size-[13px] shrink-0 ${
                                selectedGangKey === '' ? '' : monoIconClass
                              }`}
                            />
                            <span className="truncate">Semua Gang</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span
                              className={`font-badside-mono inline-flex items-center rounded-[4px] px-[5px] py-[3px] text-[10px] leading-none tabular-nums ${
                                selectedGangKey === ''
                                  ? 'bg-[var(--bs-chip-active-count-bg)] text-[var(--bs-chip-active-count-text)]'
                                  : 'bg-[var(--bs-chip-count-bg)] text-[var(--bs-chip-count-text)]'
                              }`}
                            >
                              {(data?.summary.onlineMembers ?? 0) > 0 ? (
                                <>
                                  <span
                                    className={`font-semibold ${
                                      selectedGangKey === ''
                                        ? 'text-[#57e3b8]'
                                        : 'text-[var(--bs-emerald)]'
                                    }`}
                                  >
                                    {data?.summary.onlineMembers ?? 0}
                                  </span>
                                  <span className="font-medium">
                                    /{data?.summary.totalMembers ?? 0}
                                  </span>
                                </>
                              ) : (
                                <span className="font-medium">
                                  {data?.summary.totalMembers ?? 0}
                                </span>
                              )}
                            </span>
                            {selectedGangKey === '' && <Check size={14} weight="bold" />}
                          </div>
                        </button>
                      )}

                      {filteredDropdownGangs.length === 0 ? (
                        <div className="px-3 py-5 text-center text-xs text-[var(--bs-text-secondary)]">
                          Gang &ldquo;{gangSearch}&rdquo; tidak ditemukan.
                        </div>
                      ) : (
                        filteredDropdownGangs.map((g) => {
                          const selected = selectedGangKey === g.gangKey;
                          return (
                            <button
                              key={g.id}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onClick={() => {
                                setSelectedGangKey(g.gangKey);
                                setGangDropdownOpen(false);
                              }}
                              className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12px] transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-[var(--bs-chip-active-bg)] font-bold text-[#f5f5f7]'
                                  : 'font-semibold text-[var(--bs-text-primary)] hover:bg-[var(--bs-row-hover)]'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span
                                  className="size-[8px] shrink-0 rounded-[3px]"
                                  style={{
                                    backgroundColor: selected
                                      ? '#ff6979'
                                      : g.colorHex || '#ff6979',
                                  }}
                                />
                                <span className="truncate">{g.label}</span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span
                                  className={`font-badside-mono inline-flex items-center rounded-[4px] px-[5px] py-[3px] text-[10px] leading-none tabular-nums ${
                                    selected
                                      ? 'bg-[var(--bs-chip-active-count-bg)] text-[var(--bs-chip-active-count-text)]'
                                      : 'bg-[var(--bs-chip-count-bg)] text-[var(--bs-chip-count-text)]'
                                  }`}
                                >
                                  {g.onlineCount > 0 ? (
                                    <>
                                      <span
                                        className={`font-semibold ${
                                          selected
                                            ? 'text-[#57e3b8]'
                                            : 'text-[var(--bs-emerald)]'
                                        }`}
                                      >
                                        {g.onlineCount}
                                      </span>
                                      <span className="font-medium">/{g.memberCount}</span>
                                    </>
                                  ) : (
                                    <span className="font-medium">{g.memberCount}</span>
                                  )}
                                </span>
                                {selected && <Check size={14} weight="bold" />}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Reset Filter when a specific gang is active */}
              {activeGang && (
                <button
                  type="button"
                  onClick={() => setSelectedGangKey('')}
                  className="inline-flex h-[36px] shrink-0 items-center justify-center gap-1.5 self-start rounded-[8px] border border-[var(--bs-btn-border)] bg-[var(--bs-btn-bg)] px-3 text-[11.5px] font-semibold text-[var(--bs-text-secondary)] transition-colors hover:bg-[var(--bs-btn-hover)] hover:text-[var(--bs-text-primary)] sm:self-auto cursor-pointer"
                >
                  <X size={13} />
                  <span>Tampilkan Semua Gang</span>
                </button>
              )}
            </div>
          )}
        </section>

        {/* Section 03: Daftar Anggota */}
        <section className="flex flex-col gap-[11px]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-[8px]">
              <span className="font-badside-mono inline-flex items-center rounded-[5px] bg-[var(--bs-index-bg)] px-[6px] py-[4px] text-[10px] font-semibold leading-none text-[var(--bs-index-text)]">
                03
              </span>
              <h2 className="text-[16px] font-bold leading-tight text-[var(--bs-text-primary)]">
                Daftar Anggota
              </h2>
            </div>

            <span className="inline-flex items-center rounded-[5px] bg-[var(--bs-count-pill-bg)] px-[8px] py-[4px] text-[10.5px] font-semibold leading-none text-[var(--bs-count-pill-text)] tabular-nums">
              {visiblePlayers.length} anggota
            </span>
          </div>

          {query.error ? (
            <ErrorState
              message={`Gagal memuat data playtime: ${(query.error as Error).message}`}
              onRetry={() => void query.refetch()}
            />
          ) : (
            <div className="overflow-hidden rounded-[13px] border border-[var(--bs-panel-border)] bg-[var(--bs-panel-bg)]">
              {/* Search & Filter Toolbar */}
              <div className="flex flex-col gap-[8px] border-b border-[var(--bs-panel-border)]/70 bg-[var(--bs-toolbar-bg)] px-[13px] py-[11px] md:flex-row md:items-center">
                {/* Search Box */}
                <div className="relative flex-1">
                  <img
                    src="/figma/badside/icon-search.svg"
                    alt=""
                    width={15}
                    height={15}
                    className={`pointer-events-none absolute left-[11px] top-1/2 size-[15px] -translate-y-1/2 ${monoIconClass}`}
                  />
                  <input
                    type="text"
                    placeholder="Cari nama karakter, gang, atau pangkat..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Cari nama karakter, gang, atau pangkat"
                    className="h-[37px] w-full rounded-[7px] border border-[var(--bs-panel-border)] bg-[var(--bs-input-bg)] pl-[34px] pr-3 text-[12px] font-medium text-[var(--bs-text-primary)] placeholder:text-[var(--bs-text-muted)] focus:border-[#f55365] focus:outline-none"
                  />
                </div>

                {/* Status & Sort Selects */}
                <div className="grid grid-cols-2 gap-[8px] md:flex md:shrink-0 md:items-center">
                  <div className="relative">
                    <img
                      src="/figma/badside/icon-filter.svg"
                      alt=""
                      width={14}
                      height={14}
                      className={`pointer-events-none absolute left-[10px] top-1/2 size-[14px] -translate-y-1/2 ${monoIconClass}`}
                    />
                    <select
                      value={onlineFilter}
                      onChange={(e) => setOnlineFilter(e.target.value)}
                      aria-label="Filter status online"
                      className="h-[37px] w-full appearance-none rounded-[7px] border border-[var(--bs-select-border)] bg-[var(--bs-select-bg)] pl-[30px] pr-[30px] text-[12px] font-semibold text-[var(--bs-text-primary)] focus:border-[#f55365] focus:outline-none md:w-auto cursor-pointer"
                    >
                      <option value="">Semua Status</option>
                      <option value="true">Online Saja</option>
                      <option value="false">Offline Saja</option>
                    </select>
                    <img
                      src="/figma/badside/icon-chevron.svg"
                      alt=""
                      width={13}
                      height={13}
                      className={`pointer-events-none absolute right-[10px] top-1/2 size-[13px] -translate-y-1/2 ${monoIconClass}`}
                    />
                  </div>

                  <div className="relative">
                    <img
                      src="/figma/badside/icon-sort.svg"
                      alt=""
                      width={14}
                      height={14}
                      className={`pointer-events-none absolute left-[10px] top-1/2 size-[14px] -translate-y-1/2 ${monoIconClass}`}
                    />
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortOption)}
                      aria-label="Urutkan daftar anggota"
                      className="h-[37px] w-full appearance-none rounded-[7px] border border-[var(--bs-select-border)] bg-[var(--bs-select-bg)] pl-[30px] pr-[30px] text-[12px] font-semibold text-[var(--bs-text-primary)] focus:border-[#f55365] focus:outline-none md:w-auto cursor-pointer"
                    >
                      <option value="total">Urutkan: All Time Playtime</option>
                      <option value="month">Urutkan: Playtime Bulan Ini</option>
                      <option value="week">Urutkan: Playtime Minggu Ini</option>
                      <option value="today">Urutkan: Playtime Hari Ini</option>
                      <option value="name">Urutkan: Nama A–Z</option>
                    </select>
                    <img
                      src="/figma/badside/icon-chevron.svg"
                      alt=""
                      width={13}
                      height={13}
                      className={`pointer-events-none absolute right-[10px] top-1/2 size-[13px] -translate-y-1/2 ${monoIconClass}`}
                    />
                  </div>
                </div>
              </div>

              {/* Member Roster Table */}
              {query.isLoading ? (
                <div className="divide-y divide-[var(--bs-row-border)]">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-4 px-[18px] py-[13px]"
                    >
                      <div className="flex items-center gap-3">
                        <div className="h-3.5 w-6 animate-pulse rounded bg-[var(--bs-thead-bg)]" />
                        <div className="size-[32px] animate-pulse rounded-[8px] bg-[var(--bs-thead-bg)]" />
                        <div className="h-4 w-36 animate-pulse rounded bg-[var(--bs-thead-bg)]" />
                      </div>
                      <div className="hidden gap-8 sm:flex">
                        <div className="h-3.5 w-14 animate-pulse rounded bg-[var(--bs-thead-bg)]" />
                        <div className="h-3.5 w-14 animate-pulse rounded bg-[var(--bs-thead-bg)]" />
                        <div className="h-3.5 w-14 animate-pulse rounded bg-[var(--bs-thead-bg)]" />
                        <div className="h-3.5 w-28 animate-pulse rounded bg-[var(--bs-thead-bg)]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : visiblePlayers.length === 0 ? (
                <div className="flex flex-col items-start gap-1.5 px-6 py-12 text-left">
                  <p className="text-sm font-semibold text-[var(--bs-text-primary)]">
                    Tidak ada data player yang cocok
                  </p>
                  <p className="max-w-lg text-xs leading-relaxed text-[var(--bs-text-secondary)]">
                    {search || selectedGangKey || onlineFilter
                      ? 'Coba hapus filter atau kata kunci pencarian untuk melihat seluruh pemegang kunci gang.'
                      : 'Daftar anggota akan muncul otomatis begitu server FiveM menyinkronkan data gang lewat gas_bridge.'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[960px] border-collapse text-left">
                      <thead>
                        <tr className="border-b border-[var(--bs-thead-border)] bg-[var(--bs-thead-bg)] text-[11px] font-bold text-[var(--bs-thead-text)]">
                          <th className="w-[62px] py-[11px] pl-[18px] pr-2 font-bold">#</th>
                          <th className="min-w-[220px] px-2 py-[11px] font-bold">
                            Nama Karakter
                          </th>
                          <th className="min-w-[168px] px-2 py-[11px] font-bold">
                            Gang &amp; Pangkat
                          </th>
                          <th className="w-[116px] px-2 py-[11px] font-bold">Status</th>
                          <th className="w-[110px] px-2 py-[11px] text-right font-bold">
                            {renderSortHeader('Hari Ini', 'today')}
                          </th>
                          <th className="w-[114px] px-2 py-[11px] text-right font-bold">
                            {renderSortHeader('Minggu Ini', 'week')}
                          </th>
                          <th className="w-[110px] px-2 py-[11px] text-right font-bold">
                            {renderSortHeader('Bulan Ini', 'month')}
                          </th>
                          <th className="w-[114px] px-2 py-[11px] text-right font-bold">
                            {renderSortHeader('All Time', 'total')}
                          </th>
                          <th className="w-[210px] py-[11px] pl-2 pr-[18px] text-right font-bold">
                            Terakhir Online
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--bs-row-border)]">
                        {visiblePlayers.map((p, index) => {
                          const isTopHighlight =
                            index === 0 && sortBy !== 'name' && p.totalPlaytimeSec > 0;
                          const rowBgClass = isTopHighlight
                            ? 'bg-[var(--bs-row-top)]'
                            : index % 2 === 1
                              ? 'bg-[var(--bs-row-even)]'
                              : 'bg-[var(--bs-row-odd)]';

                          return (
                            <tr
                              key={`${p.gangKey}:${p.id}`}
                              className={`${rowBgClass} transition-colors hover:bg-[var(--bs-row-hover)]`}
                            >
                              {/* Rank */}
                              <td className="font-badside-mono py-[9px] pl-[18px] pr-2 text-[11px] font-medium text-[var(--bs-text-muted)] tabular-nums">
                                {String(index + 1).padStart(2, '0')}
                              </td>

                              {/* Avatar Initials + Character Name */}
                              <td className="px-2 py-[9px]">
                                <div className="flex items-center gap-[9px]">
                                  <div
                                    className={`flex size-[32px] shrink-0 items-center justify-center rounded-[8px] border text-[10px] font-bold ${
                                      isTopHighlight
                                        ? 'border-[var(--bs-avatar-top-border)] bg-[var(--bs-avatar-top-bg)] text-[var(--bs-avatar-text)]'
                                        : 'border-[var(--bs-avatar-border)] bg-[var(--bs-avatar-bg)] text-[var(--bs-avatar-text)]'
                                    }`}
                                  >
                                    {getInitials(p.characterName)}
                                  </div>
                                  <span className="text-[13px] font-semibold text-[var(--bs-text-primary)]">
                                    {p.characterName}
                                  </span>
                                </div>
                              </td>

                              {/* Gang & Rank */}
                              <td className="px-2 py-[9px]">
                                <div className="flex flex-col gap-[3px]">
                                  <div className="flex items-center gap-[5px]">
                                    <span
                                      className="size-[5px] shrink-0 rounded-full"
                                      style={{ backgroundColor: p.gangColorHex || '#ff6979' }}
                                    />
                                    <span className="text-[10.5px] font-bold leading-none text-[var(--bs-gang-text)]">
                                      {p.gangLabel}
                                    </span>
                                  </div>
                                  <span className="text-[9.5px] font-medium leading-none text-[var(--bs-text-muted)] uppercase">
                                    {p.gradeName}
                                  </span>
                                </div>
                              </td>

                              {/* Online / Offline Badge */}
                              <td className="px-2 py-[9px]">
                                {p.isOnline ? (
                                  <span className="inline-flex items-center gap-[5px] rounded-[6px] border border-[#23d6a0]/30 bg-[#13302c] px-[8px] py-[4px] text-[10px] font-semibold leading-none text-[#57e3b8]">
                                    <span className="size-[5px] rounded-full bg-[#23d6a0]" />
                                    Online
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-[5px] rounded-[6px] bg-[var(--bs-badge-offline-bg)] px-[8px] py-[4px] text-[10px] font-semibold leading-none text-[var(--bs-badge-offline-text)]">
                                    <span className="size-[5px] rounded-full bg-[var(--bs-badge-offline-dot)]" />
                                    Offline
                                  </span>
                                )}
                              </td>

                              {/* Hari Ini */}
                              <td
                                className={`font-badside-mono px-2 py-[9px] text-right text-[11px] font-medium tabular-nums ${
                                  p.todayPlaytimeSec > 0
                                    ? 'text-[var(--bs-text-primary)]'
                                    : 'text-[var(--bs-text-muted)]'
                                }`}
                              >
                                {fmtPlaytime(p.todayPlaytimeSec)}
                              </td>

                              {/* Minggu Ini */}
                              <td
                                className={`font-badside-mono px-2 py-[9px] text-right text-[11px] font-medium tabular-nums ${
                                  p.weeklyPlaytimeSec > 0
                                    ? 'text-[var(--bs-text-primary)]'
                                    : 'text-[var(--bs-text-muted)]'
                                }`}
                              >
                                {fmtPlaytime(p.weeklyPlaytimeSec)}
                              </td>

                              {/* Bulan Ini */}
                              <td
                                className={`font-badside-mono px-2 py-[9px] text-right text-[11px] font-medium tabular-nums ${
                                  p.monthlyPlaytimeSec > 0
                                    ? 'text-[var(--bs-text-primary)]'
                                    : 'text-[var(--bs-text-muted)]'
                                }`}
                              >
                                {fmtPlaytime(p.monthlyPlaytimeSec)}
                              </td>

                              {/* All Time */}
                              <td
                                className={`font-badside-mono px-2 py-[9px] text-right text-[11px] font-semibold tabular-nums ${
                                  p.totalPlaytimeSec > 0
                                    ? 'text-[var(--bs-alltime-text)]'
                                    : 'text-[var(--bs-alltime-zero)]'
                                }`}
                              >
                                {fmtPlaytime(p.totalPlaytimeSec)}
                              </td>

                              {/* Terakhir Online */}
                              <td className="font-badside-mono py-[9px] pl-2 pr-[18px] text-right text-[10.5px] font-medium text-[var(--bs-text-muted)] tabular-nums">
                                {formatWibDateTime(p.lastSeenAt)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Table Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bs-row-border)] bg-[var(--bs-toolbar-bg)] px-[14px] py-[9px] text-[10px] font-medium text-[var(--bs-text-muted)]">
                    <span>
                      Menampilkan {visiblePlayers.length} dari {totalScopeMembers} anggota
                      {activeGang ? ` · ${activeGang.label}` : ''}
                    </span>
                    <span className="inline lg:hidden">Geser tabel →</span>
                    <span className="font-badside-mono hidden lg:inline">
                      Update Bot Discord: 00, 03, 06, 09, 12, 15, 18, 21 WIB · Absensi 19:00–02:00 WIB
                    </span>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </main>

      {canResetPlaytime && (
        <PlaytimeResetModal
          open={resetModalOpen}
          onClose={() => setResetModalOpen(false)}
          gangs={data?.gangs.map((g) => ({ id: g.id, gangKey: g.gangKey, label: g.label })) ?? []}
          defaultScopeValue={selectedGangKey}
          scopeMode="gangKey"
          onSuccess={handleResetSuccess}
        />
      )}
    </div>
  );
}
