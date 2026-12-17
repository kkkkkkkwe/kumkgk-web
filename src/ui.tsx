import React, { useEffect, useRef } from 'react';
import { ArrowRight, X } from 'lucide-react';

export function Sheet({ title, subtitle, onClose, tall, children }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  tall?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      // Only the topmost sheet reacts.
      const all = document.querySelectorAll('[role="dialog"]');
      if (e.key === 'Escape' && all[all.length - 1] === ref.current) close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4" onClick={onClose}>
      <div
        ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className={`sheet ${tall ? 'h-[86dvh]' : 'max-h-[86dvh]'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-5 pb-3 pt-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold leading-tight">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[13px] text-mute">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="icon-btn bg-soft" aria-label="Закрыть"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5" style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function SettingRow({ Icon, title, value, onClick }: {
  Icon: React.ElementType;
  title: string;
  value?: string;
  onClick: () => void;
}) {
  return (
    <button onClick={onClick} className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
      <span className="avatar"><Icon className="h-4 w-4" /></span>
      <span className="flex-1 text-[15px] font-medium">{title}</span>
      {value ? <span className="text-sm text-mute">{value}</span> : <ArrowRight className="h-4 w-4 text-mute" />}
    </button>
  );
}
