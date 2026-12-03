import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderPlus, Layers } from 'lucide-react';
import { BrickButton } from '../../../components/brick-system';
import { useIdolStore } from '../store/idolStore';
import { id } from '../../../i18n';

export const IdolEmptyState: React.FC = () => {
  const navigate = useNavigate();
  const setMode = useIdolStore((s) => s.setMode);

  return (
    <div
      style={{
        backgroundColor: '#066296',
        boxShadow:
          'inset 2px 2px 0 rgba(135,206,255,0.28), inset -2px -3px 0 rgba(3,48,82,0.65), 0 16px 32px rgba(4,28,52,0.36)',
      }}
      className="plastic-grain mx-auto flex max-w-2xl flex-col items-center gap-6 p-8 text-center text-[#FFF9EB] sm:p-10"
    >
      <div
        style={{ boxShadow: '4px 6px 12px rgba(4,28,52,0.32)' }}
        className="flex h-16 w-16 items-center justify-center bg-[#FFCC13] text-[#17222C]"
      >
        <FolderPlus className="h-8 w-8" />
      </div>

      <div>
        <h2 className="text-2xl font-extrabold text-[#FFF9EB]">
          Koleksi PNG Idol Belum Tersedia
        </h2>
        <p className="mt-2 text-sm font-medium leading-relaxed text-[#CBE6FA]">
          Masukkan aset PNG idol ber-background transparan ke folder yang sudah disiapkan, lalu
          jalankan satu perintah sinkronisasi:
        </p>
      </div>

      <div className="w-full bg-[#054E78] p-4 text-left font-mono text-xs leading-relaxed text-[#FFE673] shadow-[inset_2px_2px_6px_rgba(0,0,0,0.35)]">
        <p className="text-[#FFF9EB]">1. Masukkan PNG transparan ke:</p>
        <p className="mt-1">assets/raw-idols/aespa/winter/pose-01.png</p>
        <p>assets/raw-idols/enhypen/jay/pose-01.png</p>
        <p>assets/raw-idols/cortis/martin/pose-01.png</p>
        <p className="mt-3 text-[#FFF9EB]">2. Jalankan perintah:</p>
        <p className="mt-1 font-bold">npm run idols:sync</p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
        <BrickButton
          label={id.idol.emptyStateCta}
          color="yellow"
          studCount={4}
          size="md"
          icon={<Layers className="h-4 w-4" />}
          onClick={() => {
            setMode('classic');
            navigate('/frames');
          }}
        />
      </div>
    </div>
  );
};
