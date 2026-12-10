import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrickStud, getBrickColorSpec } from '../components/brick-system';
import { FILTER_REGISTRY } from '../features/filters/registry';
import {
  getCachedFilterThumbnail,
  requestFilterThumbnail,
} from '../features/filters/thumbnailCache';
import type { FilterRegistryEntry } from '../features/filters/types';
import { formatPackagePriceIdr, PHOTO_PACKAGES } from '../features/packages/packages';
import { fetchPaymentPublicConfig } from '../features/payments/paymentApi';
import { fetchCatalogSync } from '../features/catalog/catalogSync';
import { useSessionStore } from '../state/session';
import { playBrickSnap } from '../utils/sound';
import { id } from '../i18n';

/**
 * 6 independent column durations `tuned for ~42–59 px/s (40–60 px/s target)
 * smooth continuous motion across a ~1,200px single-set height:
 * - Odd columns (index 0, 2, 4 -> Col 1, 3, 5) flow UP
 * - Even columns (index 1, 3, 5 -> Col 2, 4, 6) flow DOWN
 */
const FILTER_COLUMN_DURATIONS_SEC = [21.6, 25.4, 20.4, 28.2, 23.6, 26.8] as const;
const FILTER_COLUMN_COUNT = FILTER_COLUMN_DURATIONS_SEC.length;
const ITEMS_PER_COLUMN = 13;

function buildFilterColumns(entries: FilterRegistryEntry[]): FilterRegistryEntry[][] {
  if (entries.length === 0) return [];
  const cols: FilterRegistryEntry[][] = Array.from({ length: FILTER_COLUMN_COUNT }, () => []);
  for (let i = 0; i < FILTER_COLUMN_COUNT * ITEMS_PER_COLUMN; i++) {
    cols[i % FILTER_COLUMN_COUNT].push(entries[i % entries.length]);
  }
  return cols;
}

interface PackageLegoButtonProps {
  testId: string;
  title: string;
  price: number;
  caption: string;
  onClick: () => void;
}

/**
 * Stationary overhead 90° yellow LEGO brick CTA button with raised circular studs
 * (inner highlight + bottom-right shadow), hover lift, and tactile pressed state.
 */
const PackageLegoButton: React.FC<PackageLegoButtonProps> = ({
  testId,
  title,
  price,
  caption,
  onClick,
}) => {
  const yellow = getBrickColorSpec('yellow', 'vivid');

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        data-testid={testId}
        onClick={onClick}
        aria-label={`Mulai ${title} ${formatPackagePriceIdr(price)}`}
        style={{
          backgroundColor: yellow.main,
          color: yellow.text,
          boxShadow: `inset 3px 3px 0 ${yellow.rimLight}, inset -3px -4px 0 ${yellow.rimDark}, 0 8px 0 #A87C00, 0 20px 38px rgba(2, 14, 26, 0.62)`,
        }}
        className="plastic-grain group relative flex w-[250px] cursor-pointer flex-col items-center justify-center rounded-none border-0 px-6 pb-6 pt-9 text-center transition-all duration-150 ease-out hover:-translate-y-1.5 hover:brightness-[1.03] active:translate-y-1 active:shadow-[inset_3px_3px_0_rgba(255,244,184,0.85),inset_-3px_-4px_0_rgba(176,130,0,0.62),0_3px_0_#A87C00,0_8px_16px_rgba(4,24,44,0.45)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FFF9EB] sm:w-[288px] sm:pb-7 sm:pt-10"
      >
        {/* Top row of 4 raised 3-color circular LEGO studs */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-4 right-4 top-2.5 flex justify-between px-2"
        >
          {[0, 1, 2, 3].map((idx) => (
            <BrickStud
              key={idx}
              baseColor={yellow.main}
              highlightColor={yellow.highlight}
              shadowColor={yellow.shadow}
              size={22}
              elevation="high"
            />
          ))}
        </span>

        <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-[#17222C]/85 sm:text-sm">
          Mulai
        </span>
        <span className="mt-1 font-display text-2xl font-extrabold leading-tight tracking-tight text-[#17222C] sm:text-3xl">
          {title}
        </span>
        <span className="mt-2.5 inline-block bg-[#17222C] px-3.5 py-1 text-base font-extrabold tracking-wide text-[#FFCC13] sm:text-lg">
          {formatPackagePriceIdr(price)}
        </span>
      </button>

      <p className="bg-[#051F34]/90 px-3.5 py-1 text-center text-xs font-bold tracking-wide text-[#FFF9EB] shadow-[0_6px_14px_rgba(2,14,26,0.48)] sm:text-[13px]">
        {caption}
      </p>
    </div>
  );
};

interface FilterWallTileProps {
  entry: FilterRegistryEntry;
}

/**
 * Pure non-interactive filter thumbnail tile (no click, no hover effect, shared memory cache).
 */
const FilterWallTile: React.FC<FilterWallTileProps> = React.memo(({ entry }) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => getCachedFilterThumbnail(entry.id));

  useEffect(() => {
    if (thumbUrl) return;
    return requestFilterThumbnail(entry.id, (url) => {
      setThumbUrl(url);
    });
  }, [entry.id, thumbUrl]);

  return (
    <div
      data-filter-id={entry.id}
      className="relative aspect-[4/3] w-full select-none overflow-hidden border border-white/10 bg-[#0A253C]"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt=""
          decoding="async"
          draggable={false}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="h-full w-full bg-[#064A73]/60" />
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-[#061829]/78 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-[#FFF9EB]/95">
        {entry.name}
      </span>
    </div>
  );
});

/**
 * Bottom-left colorful LEGO brick corner decoration (red, yellow, green, blue, orange)
 * matching sharp 90° overhead brick aesthetics.
 */
const BottomLeftCornerBricks: React.FC = () => {
  const red = getBrickColorSpec('red', 'vivid');
  const yellow = getBrickColorSpec('yellow', 'vivid');
  const green = getBrickColorSpec('green', 'vivid');
  const blue = getBrickColorSpec('blue', 'vivid');
  const orange = getBrickColorSpec('orange', 'vivid');

  const renderBrick = (
    spec: ReturnType<typeof getBrickColorSpec>,
    cols: number,
    rows: number,
    className: string,
  ) => (
    <div
      style={{
        backgroundColor: spec.main,
        boxShadow: `inset 2px 2px 0 ${spec.rimLight}, inset -2px -3px 0 ${spec.rimDark}, 3px 5px 10px rgba(4,24,44,0.42)`,
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
      }}
      className={`plastic-grain grid place-items-center gap-1.5 p-1.5 ${className}`}
    >
      {Array.from({ length: cols * rows }).map((_, i) => (
        <BrickStud
          key={i}
          baseColor={spec.main}
          highlightColor={spec.highlight}
          shadowColor={spec.shadow}
          size={12}
          elevation="low"
        />
      ))}
    </div>
  );

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute bottom-3 left-3 z-10 hidden select-none flex-col items-start gap-1 sm:flex"
    >
      <div className="flex items-end gap-1">
        {renderBrick(orange, 1, 2, 'w-6 h-12')}
        {renderBrick(green, 2, 1, 'w-12 h-6')}
      </div>
      <div className="flex items-end gap-1">
        {renderBrick(red, 2, 2, 'w-12 h-12')}
        {renderBrick(yellow, 3, 1, 'w-[72px] h-6')}
        {renderBrick(blue, 2, 1, 'w-12 h-6')}
      </div>
    </div>
  );
};

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const setPhase = useSessionStore((s) => s.setPhase);
  const setPendingPackage = useSessionStore((s) => s.setPendingPackage);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);

  const filterColumns = useMemo(() => buildFilterColumns(FILTER_REGISTRY), []);
  const [livePricing, setLivePricing] = useState<{
    basicPrice: number;
    premiumPrice: number;
    durationMinutes: number;
    overtimeFee: number;
    toleranceMinutes: number;
  }>({
    basicPrice: PHOTO_PACKAGES.BASIC.price,
    premiumPrice: PHOTO_PACKAGES.PREMIUM.price,
    durationMinutes: Math.round(PHOTO_PACKAGES.BASIC.durationSeconds / 60),
    overtimeFee: 5000,
    toleranceMinutes: 5,
  });

  useEffect(() => {
    setPhase('home');
  }, [setPhase]);

  useEffect(() => {
    let active = true;
    void fetchPaymentPublicConfig()
      .then((cfg) => {
        if (!active) return;
        const durationMin = Math.max(
          1,
          Math.round((cfg.packages.BASIC?.durationSeconds ?? 600) / 60),
        );
        const tolMin = Math.max(
          1,
          Math.round((cfg.overtimePaymentThresholdSeconds ?? 300) / 60),
        );
        setLivePricing({
          basicPrice: cfg.packages.BASIC?.price ?? PHOTO_PACKAGES.BASIC.price,
          premiumPrice: cfg.packages.PREMIUM?.price ?? PHOTO_PACKAGES.PREMIUM.price,
          durationMinutes: durationMin,
          overtimeFee: cfg.overtimeFee ?? 5000,
          toleranceMinutes: tolMin,
        });
      })
      .catch(() => {
        // Keep default fallback pricing
      });
    return () => {
      active = false;
    };
  }, []);

  const [maintenanceMode, setMaintenanceMode] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchCatalogSync().then((synced) => {
      if (!active || !synced?.publicSettings) return;
      setMaintenanceMode(Boolean(synced.publicSettings.maintenanceMode));
    });
    return () => {
      active = false;
    };
  }, []);

  const handleChoosePackage = (packageId: 'BASIC' | 'PREMIUM') => {
    if (maintenanceMode) return;
    playBrickSnap(soundEnabled);
    // Do NOT start the 15-minute session timer before verified payment succeeds!
    setPendingPackage(packageId);
    navigate(`/payment?pkg=${packageId}`);
  };

  return (
    <main
      data-testid="homepage-split-layout"
      className="relative z-10 grid min-h-0 w-full flex-1 grid-cols-1 md:grid-cols-2"
    >
      {maintenanceMode && (
        <div
          role="alert"
          data-testid="maintenance-mode-overlay"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#051F33]/95 p-6 text-center text-[#FFF9EB]"
        >
          <div className="max-w-md border-4 border-[#FFCC13] bg-[#064A73] p-8 shadow-2xl">
            <h1 className="font-display text-3xl font-black uppercase text-[#FFCC13]">
              Sedang Dalam Perawatan
            </h1>
            <p className="mt-3 text-sm font-semibold text-[#D8EEFF]">
              Photobox CekrekLabs sedang dalam mode perawatan sementara oleh petugas. Silakan tunggu sebentar.
            </p>
          </div>
        </div>
      )}
      {/* Official CekrekLabs 3D LEGO Logo */}
      <div className="pointer-events-none fixed left-3.5 top-2.5 z-30">
        <img
          src="/cekreklabs-logo.png"
          alt={id.navbar.brand}
          data-testid="homepage-brand-logo"
          className="h-14 w-auto select-none object-contain drop-shadow-[0_6px_14px_rgba(4,24,44,0.48)] sm:h-16"
          draggable={false}
        />
      </div>

      {/* LEFT 50% — PAKET BASIC (Tanpa Filter, Rp25.000) on LEGO Blue Baseplate */}
      <section
        aria-label="Paket Tanpa Filter"
        data-testid="package-panel-basic"
        className="relative flex min-h-[46dvh] flex-col items-center justify-center overflow-hidden border-b-2 border-[#043454]/60 p-6 md:min-h-0 md:border-b-0 md:border-r-2 md:border-[#043454]/70"
      >
        <BottomLeftCornerBricks />

        <div className="relative z-20 flex flex-col items-center">
          <PackageLegoButton
            testId="start-basic-btn"
            title={PHOTO_PACKAGES.BASIC.title}
            price={livePricing.basicPrice}
            caption={`Foto natural · Sesi ${livePricing.durationMinutes} menit`}
            onClick={() => handleChoosePackage('BASIC')}
          />
        </div>
      </section>

      {/* RIGHT 50% — PAKET PREMIUM (Dengan Filter, Rp30.000) over Fast Non-Interactive Animated Filter Wall */}
      <section
        aria-label="Paket Dengan Filter"
        data-testid="package-panel-premium"
        className="relative flex min-h-[50dvh] flex-col items-center justify-center overflow-hidden bg-[#062238] md:min-h-0"
      >
        {/* Pure non-interactive multi-column infinite scrolling filter background (pointer-events-none) */}
        <div
          aria-hidden="true"
          data-testid="animated-filter-background"
          style={{ contain: 'layout paint' }}
          className="pointer-events-none absolute inset-0 select-none overflow-hidden px-1.5"
        >
          <div className="grid h-full w-full grid-cols-5 gap-1.5 sm:grid-cols-6">
            {filterColumns.map((colEntries, colIdx) => {
              // 1-based column number: odd (1, 3, 5 -> colIdx 0, 2, 4) moves UP; even (2, 4, 6 -> colIdx 1, 3, 5) moves DOWN
              const isOddColumn = colIdx % 2 === 0;
              const durationSec = FILTER_COLUMN_DURATIONS_SEC[colIdx];
              return (
                <div
                  key={colIdx}
                  data-testid={`filter-column-${colIdx + 1}`}
                  data-direction={isOddColumn ? 'up' : 'down'}
                  className={`relative h-full overflow-hidden ${colIdx === 5 ? 'hidden sm:block' : ''}`}
                >
                  <div
                    style={{ animationDuration: `${durationSec}s` }}
                    className={`flex flex-col ${isOddColumn ? 'filter-col-up' : 'filter-col-down'}`}
                  >
                    {/* Set A (pb-1.5 matches gap-1.5 so -50% loop is sub-pixel exact with zero jump!) */}
                    <div className="flex flex-col gap-1.5 pb-1.5">
                      {colEntries.map((entry, idx) => (
                        <FilterWallTile key={`a-${colIdx}-${idx}-${entry.id}`} entry={entry} />
                      ))}
                    </div>
                    {/* Set B (exact duplicate for seamless infinite loop) */}
                    <div className="flex flex-col gap-1.5 pb-1.5">
                      {colEntries.map((entry, idx) => (
                        <FilterWallTile key={`b-${colIdx}-${idx}-${entry.id}`} entry={entry} />
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Dark readability scrim (pointer-events-none) so fast-moving background never reduces CTA legibility */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-[#051626]/52"
        />

        {/* Stationary centered yellow LEGO button — ONLY interactive element on the right half */}
        <div className="relative z-20 flex flex-col items-center p-6">
          <PackageLegoButton
            testId="start-premium-btn"
            title={PHOTO_PACKAGES.PREMIUM.title}
            price={livePricing.premiumPrice}
            caption={`Bebas pilih filter · Sesi ${livePricing.durationMinutes} menit`}
            onClick={() => handleChoosePackage('PREMIUM')}
          />
        </div>
      </section>

      {/* Clear upfront session duration & overtime fee policy strip (visible on homepage before payment) */}
      <div
        data-testid="home-overtime-policy"
        className="pointer-events-none fixed inset-x-0 bottom-9 z-30 flex justify-center px-3"
      >
        <div
          style={{
            boxShadow: '0 8px 20px rgba(2, 14, 26, 0.55)',
          }}
          className="pointer-events-auto flex max-w-4xl flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t-2 border-[#FFCC13] bg-[#061C2E]/94 px-4 py-2 text-center text-[11px] font-bold text-[#E6F4FF] sm:text-xs"
        >
          <span>Durasi sesi {livePricing.durationMinutes} menit.</span>
          <span aria-hidden="true" className="text-[#FFCC13]">•</span>
          <span>Toleransi tambahan waktu {livePricing.toleranceMinutes} menit.</span>
          <span aria-hidden="true" className="text-[#FFCC13]">•</span>
          <span className="text-[#FFE673]">
            Penggunaan lebih dari {livePricing.durationMinutes + livePricing.toleranceMinutes} menit dikenakan biaya tambahan {formatPackagePriceIdr(livePricing.overtimeFee)}.
          </span>
          <span aria-hidden="true" className="text-[#FFCC13]">•</span>
          <span>Biaya tambahan wajib dilunasi sebelum mencetak foto.</span>
          <span aria-hidden="true" className="text-[#FFCC13]">•</span>
          <span className="text-[#CBE6FA]">
            Semua jepretan (termasuk foto ulang) disimpan di galeri pribadi QR selama 7 hari lalu dihapus otomatis.
          </span>
        </div>
      </div>
    </main>
  );
};
