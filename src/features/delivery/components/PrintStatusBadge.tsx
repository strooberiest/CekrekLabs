import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Loader2, Printer, RotateCcw, ShieldAlert } from 'lucide-react';
import type { PrintJobState } from '../types';
import { id, translateCustomerError } from '../../../i18n';

interface PrintStatusBadgeProps {
  printJob: PrintJobState;
  onOperatorRetry?: (pin: string) => Promise<void>;
  /** Chrome cannot confirm a print, so staff may also reprint a sheet that never came out. */
  canReprint?: boolean;
}

/**
 * Compact, honest print status indicator for /send-photo and /thank-you.
 * Never claims completion unless the spooler explicitly confirmed it.
 * Shows an operator-only PIN-protected retry trigger strictly on explicit `error`.
 */
export const PrintStatusBadge: React.FC<PrintStatusBadgeProps> = ({
  printJob,
  onOperatorRetry,
  canReprint = false,
}) => {
  const [retryOpen, setRetryOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [retryErr, setRetryErr] = useState<string | null>(null);

  const retryAllowed =
    printJob.status === 'error' || (canReprint && printJob.status === 'unknown');
  const isConfirmedDone =
    printJob.status === 'completed' && printJob.completionConfirmed === true;

  const badgeMeta = (() => {
    if (isConfirmedDone) {
      return {
        bg: 'bg-[#219B20]/95 text-[#FFF9EB]',
        icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />,
        label: id.printStatus.completedLabel,
        detail: id.printStatus.completedDetail,
      };
    }
    if (printJob.status === 'printing') {
      return {
        bg: 'bg-[#0872BE] text-[#FFF9EB]',
        icon: <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />,
        label: id.printStatus.printingLabel,
        detail: id.printStatus.printingDetail,
      };
    }
    if (printJob.status === 'queued') {
      return {
        bg: 'bg-[#054E78] text-[#FFE673]',
        icon: <Clock className="h-3.5 w-3.5 shrink-0" />,
        label: id.printStatus.queuedLabel,
        detail: id.printStatus.queuedDetail,
      };
    }
    if (printJob.status === 'preparing') {
      return {
        bg: 'bg-[#FFCC13] text-[#17222C]',
        icon: <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />,
        label: id.printStatus.preparingLabel,
        detail: id.printStatus.preparingDetail,
      };
    }
    if (printJob.status === 'error') {
      return {
        bg: 'bg-[#E52420] text-[#FFF9EB]',
        icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0" />,
        label: id.printStatus.errorLabel,
        detail: translateCustomerError(printJob.error, 'print'),
      };
    }
    if (printJob.status === 'unknown' || printJob.status === 'completed') {
      return {
        bg: 'bg-[#B36A00] text-[#FFF9EB]',
        icon: <Printer className="h-3.5 w-3.5 shrink-0" />,
        label: id.printStatus.unknownLabel,
        detail: id.printStatus.unknownDetail,
      };
    }
    return {
      bg: 'bg-[#054E78] text-[#CBE6FA]',
      icon: <Printer className="h-3.5 w-3.5 shrink-0" />,
      label: id.printStatus.readyLabel,
      detail: id.printStatus.readyDetail,
    };
  })();

  const handleOperatorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onOperatorRetry || retrying) return;
    setRetrying(true);
    setRetryErr(null);
    try {
      await onOperatorRetry(pin.trim());
      setPin('');
      setRetryOpen(false);
    } catch (err) {
      setRetryErr(
        translateCustomerError(
          err instanceof Error ? err.message : id.printStatus.retryFailed,
          'print',
        ),
      );
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        role="status"
        aria-live="polite"
        data-testid="print-status-badge"
        data-print-status={printJob.status}
        className={`plastic-grain inline-flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs font-extrabold shadow-[0_4px_10px_rgba(4,28,52,0.28)] ${badgeMeta.bg}`}
      >
        <span className="inline-flex items-center gap-1.5">
          <Printer className="h-3.5 w-3.5 shrink-0 opacity-90" />
          <span className="uppercase tracking-wider">
            {id.printStatus.prefix}: {badgeMeta.label}
          </span>
          {badgeMeta.icon}
        </span>
        <span className="text-[11px] font-bold opacity-90">{badgeMeta.detail}</span>

        {/* Operator-only retry, never while a print is still active */}
        {retryAllowed && onOperatorRetry && (
          <button
            type="button"
            onClick={() => {
              setRetryOpen((v) => !v);
              setRetryErr(null);
            }}
            className="ml-auto inline-flex items-center gap-1 bg-[#17222C] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#FFE673] hover:bg-black"
          >
            <ShieldAlert className="h-3 w-3" />
            <span>{id.printStatus.operatorRetry}</span>
          </button>
        )}
      </div>

      {retryOpen && retryAllowed && onOperatorRetry && (
        <form
          onSubmit={(e) => void handleOperatorSubmit(e)}
          className="flex flex-wrap items-center gap-2 bg-[#043654] p-2.5 text-xs text-[#FFF9EB]"
        >
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#FFE673]">
            {id.printStatus.staffPinLabel}
          </span>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="PIN"
            aria-label={id.printStatus.staffPinAria}
            className="w-24 border-0 bg-[#02253B] px-2 py-1 text-xs font-bold text-[#FFF9EB] placeholder:text-[#86B6D6] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
          />
          <button
            type="submit"
            disabled={retrying || !pin.trim()}
            className="inline-flex items-center gap-1 bg-[#FFCC13] px-2.5 py-1 text-[11px] font-extrabold uppercase text-[#17222C] disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{retrying ? id.printStatus.retrying : id.printStatus.confirmRetry}</span>
          </button>
          {retryErr && <span className="w-full text-[11px] font-bold text-[#FF9E9C]">{retryErr}</span>}
        </form>
      )}
    </div>
  );
};
