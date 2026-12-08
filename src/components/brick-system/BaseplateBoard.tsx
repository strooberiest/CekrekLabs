import React from 'react';

interface BaseplateBoardProps {
  children: React.ReactNode;
  maxWidth?: '5xl' | '6xl';
  className?: string;
}

/**
 * Consistent tabletop board layout enforcing generous, breathable V3 spacing
 * (40px–56px between major groups on desktop, proportional on mobile).
 */
export const BaseplateBoard: React.FC<BaseplateBoardProps> = ({
  children,
  maxWidth = '6xl',
  className = '',
}) => {
  const mw = maxWidth === '5xl' ? 'max-w-5xl' : 'max-w-6xl';
  return (
    <main
      className={`relative z-10 mx-auto flex ${mw} flex-col gap-7 px-5 pb-20 pt-4 sm:px-8 sm:pt-5 lg:gap-8 ${className}`}
    >
      {children}
    </main>
  );
};
