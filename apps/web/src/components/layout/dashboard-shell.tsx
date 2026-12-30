'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  CalendarCheck,
  ChartLineUp,
  ClockCounterClockwise,
  DiscordLogo,
  FileArrowDown,
  Gear,
  HardDrives,
  List,
  Moon,
  ShieldCheck,
  SignOut,
  SquaresFour,
  Sun,
  Trophy,
  UserCircleGear,
  UsersFour,
  UsersThree,
  WarningOctagon,
  Scroll,
  X,
} from '@phosphor-icons/react';
import { PERMISSIONS } from '@gas/shared';
import { useAuth, useTheme } from '@/components/providers';
import { PublicPlaytimeBoard } from '@/components/public/public-playtime-board';
import { Button } from '@/components/ui/primitives';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; weight?: 'regular' | 'fill' }>;
  requiredAny?: string[];
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Operasional',
    items: [
      { href: '/', label: 'Overview', icon: SquaresFour },
      { href: '/gangs', label: 'Gang Management', icon: UsersFour, requiredAny: [PERMISSIONS.GANGS_READ_ALL, PERMISSIONS.GANGS_READ_OWN] },
      { href: '/members', label: 'Members', icon: UsersThree, requiredAny: [PERMISSIONS.MEMBERS_READ_ALL, PERMISSIONS.MEMBERS_READ_OWN_GANG, PERMISSIONS.MEMBERS_READ_SELF] },
      { href: '/attendance', label: 'Attendance', icon: CalendarCheck, requiredAny: [PERMISSIONS.ATTENDANCE_READ_ALL, PERMISSIONS.ATTENDANCE_READ_OWN_GANG, PERMISSIONS.ATTENDANCE_READ_SELF] },
      { href: '/inactivity', label: 'Inactivity', icon: WarningOctagon, requiredAny: [PERMISSIONS.ATTENDANCE_READ_ALL, PERMISSIONS.ATTENDANCE_READ_OWN_GANG] },
    ],
  },
  {
    title: 'Analitik & Laporan',
    items: [
      { href: '/analytics', label: 'Playtime Analytics', icon: ChartLineUp, requiredAny: [PERMISSIONS.ANALYTICS_READ, PERMISSIONS.DASHBOARD_READ] },
      { href: '/ranking', label: 'Ranking', icon: Trophy, requiredAny: [PERMISSIONS.RANKING_READ] },
      { href: '/sessions', label: 'Session History', icon: ClockCounterClockwise, requiredAny: [PERMISSIONS.SESSIONS_READ_ALL, PERMISSIONS.SESSIONS_READ_OWN_GANG, PERMISSIONS.SESSIONS_READ_SELF] },
      { href: '/reports', label: 'Reports & Export', icon: FileArrowDown, requiredAny: [PERMISSIONS.REPORTS_EXPORT_GLOBAL, PERMISSIONS.REPORTS_EXPORT_OWN_GANG] },
    ],
  },
  {
    title: 'Integrasi & Sistem',
    items: [
      { href: '/discord', label: 'Discord Integration', icon: DiscordLogo, requiredAny: [PERMISSIONS.DISCORD_READ] },
      { href: '/servers', label: 'Server & Bridge', icon: HardDrives, requiredAny: [PERMISSIONS.SERVERS_READ] },
      { href: '/users', label: 'Users', icon: UserCircleGear, requiredAny: [PERMISSIONS.USERS_MANAGE] },
      { href: '/roles', label: 'Roles & Permissions', icon: ShieldCheck, requiredAny: [PERMISSIONS.ROLES_MANAGE, PERMISSIONS.USERS_MANAGE] },
      { href: '/audit-logs', label: 'Audit Logs', icon: Scroll, requiredAny: [PERMISSIONS.AUDIT_READ] },
      { href: '/settings', label: 'System Settings', icon: Gear, requiredAny: [PERMISSIONS.SETTINGS_READ] },
    ],
  },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isLoading, hasPermission, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isPublicHome = pathname === '/';

  useEffect(() => {
    if (!isLoading && !user && !isPublicHome) {
      router.replace('/login');
    }
  }, [isLoading, user, isPublicHome, router]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  if (!isLoading && !user && isPublicHome) {
    return <PublicPlaytimeBoard />;
  }

  if (isLoading || !user) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        <img
          src="/brand/ophelia-mark.png"
          alt="Ophelia Roleplay Emblem"
          className="h-14 w-auto object-contain drop-shadow-[0_4px_16px_rgba(220,38,56,0.35)]"
        />
        <img
          src="/brand/ophelia-logo.png"
          alt="Ophelia Roleplay"
          className="h-8 w-auto object-contain drop-shadow-[0_1px_3px_rgba(0,0,0,0.45)]"
        />
        <span>Memuat sesi Ophelia Roleplay GAS...</span>
      </div>
    );
  }

  const renderNav = () => (
    <nav className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
      {NAV_GROUPS.map((group) => {
        const visible = group.items.filter(
          (item) => !item.requiredAny || item.requiredAny.some((p) => hasPermission(p))
        );
        if (visible.length === 0) return null;
        return (
          <div key={group.title} className="flex flex-col gap-1">
            <span className="px-2.5 text-[11px] font-medium text-[var(--text-secondary)]">
              {group.title}
            </span>
            {visible.map((item) => {
              const active =
                item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
                    active
                      ? 'bg-[var(--accent-primary)]/14 font-medium text-[var(--accent-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon size={17} weight={active ? 'fill' : 'regular'} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:flex">
        <div className="flex flex-col gap-2 border-b border-[var(--border-subtle)] px-4 py-4">
          <Link href="/" className="block">
            <img
              src="/brand/ophelia-logo.png"
              alt="Ophelia Roleplay"
              className="h-10 w-auto object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
            />
          </Link>
          <div className="flex items-center justify-between font-mono text-[10px] text-[var(--text-secondary)]">
            <span>GANG ATTENDANCE</span>
            <span className="font-semibold text-[var(--accent-primary)]">QBOX · WIB</span>
          </div>
        </div>

        {renderNav()}

        <div className="border-t border-[var(--border-subtle)] p-3 space-y-2.5">
          <Link
            href="/playtime"
            className="flex items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            Lihat Board Publik (Player)
          </Link>
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                {user.displayName}
              </p>
              <p className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                {user.roles[0]?.name ?? 'Member'}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={toggleTheme}
                aria-label="Ganti tema tampilan"
                title="Ganti tema"
              >
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={logout}
                aria-label="Keluar"
                title="Keluar"
              >
                <SignOut size={16} />
              </Button>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/55"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="flex h-14 items-center justify-between border-b border-[var(--border-subtle)] px-4">
              <img
                src="/brand/ophelia-logo.png"
                alt="Ophelia Roleplay"
                className="h-8 w-auto object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
              />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                <X size={18} />
              </button>
            </div>
            {renderNav()}
          </aside>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top header */}
        <header className="flex h-14 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 lg:hidden">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="rounded-md border border-[var(--border-subtle)] p-1.5"
              aria-label="Buka navigasi"
            >
              <List size={18} />
            </button>
            <img
              src="/brand/ophelia-logo.png"
              alt="Ophelia Roleplay"
              className="h-8 w-auto object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={toggleTheme}>
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </Button>
            <Button variant="ghost" size="sm" onClick={logout}>
              <SignOut size={16} />
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 md:px-8 md:py-7">
          {children}
        </main>
      </div>
    </div>
  );
}
