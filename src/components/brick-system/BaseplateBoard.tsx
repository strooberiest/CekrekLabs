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
      className={`relative z-10 mx-auto flex ${mw} flex-col gap-10 px-5 pb-24 pt-8 sm:px-8 sm:pt-10 lg:gap-12 ${className}`}
    >
      {children}
    </main>
  );
};
