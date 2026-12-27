import React from 'react';
import fullLogoSvg from '../assets/mgPhotoLogo.svg?raw';
import markLogoSvg from '../assets/mgPhotoMark.svg?raw';

export interface MgPhotoLogoProps {
  /** 'full' = camera/M/aperture mark + mgPhoto wordmark; 'mark' = icon mark only */
  variant?: 'full' | 'mark';
  className?: string;
}

/**
 * Vector SVG brand logo for mgPhoto (traced from mgPhotoLogo.png).
 * Uses `fill="currentColor"` so it adapts cleanly to dark splash screens and studio toolbars.
 */
export const MgPhotoLogo: React.FC<MgPhotoLogoProps> = ({
  variant = 'full',
  className = 'w-32 h-32 text-white',
}) => {
  const rawSvg = variant === 'mark' ? markLogoSvg : fullLogoSvg;
  const sizedSvg = rawSvg.replace(
    '<svg ',
    '<svg width="100%" height="100%" preserveAspectRatio="xMidYMid meet" '
  );

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      aria-label="mgPhoto Logo"
      role="img"
      dangerouslySetInnerHTML={{ __html: sizedSvg }}
    />
  );
};
