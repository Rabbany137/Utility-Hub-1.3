import React, { useCallback, useEffect, useState } from 'react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'motion/react';

interface Tilt3DCardProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  tiltMaxDeg?: number;
  interactive?: boolean;
  onClick?: () => void;
}

export function Tilt3DCard({
  children,
  className = '',
  delay = 0,
  tiltMaxDeg = 3.2,
  interactive = true,
  onClick,
}: Tilt3DCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [canTilt, setCanTilt] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !interactive || prefersReducedMotion) {
      setCanTilt(false);
      return;
    }
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const sync = () => setCanTilt(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [interactive, prefersReducedMotion]);

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const rawGlareX = useMotionValue(50);
  const rawGlareY = useMotionValue(25);
  const rawGlareOpacity = useMotionValue(0);

  const rotateX = useSpring(rawRotateX, { stiffness: 145, damping: 22, mass: 0.75 });
  const rotateY = useSpring(rawRotateY, { stiffness: 145, damping: 22, mass: 0.75 });
  const glareX = useSpring(rawGlareX, { stiffness: 130, damping: 24 });
  const glareY = useSpring(rawGlareY, { stiffness: 130, damping: 24 });
  const glareOpacity = useSpring(rawGlareOpacity, { stiffness: 120, damping: 24 });

  const glareBackground = useMotionTemplate`radial-gradient(360px circle at ${glareX}% ${glareY}%, rgba(20, 184, 166, 0.12), rgba(255, 255, 255, 0.06) 45%, transparent 78%)`;

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!canTilt) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      rawRotateY.set((px - 0.5) * (tiltMaxDeg * 2));
      rawRotateX.set((0.5 - py) * (tiltMaxDeg * 2));
      rawGlareX.set(px * 100);
      rawGlareY.set(py * 100);
      rawGlareOpacity.set(1);
    },
    [canTilt, tiltMaxDeg, rawRotateX, rawRotateY, rawGlareX, rawGlareY, rawGlareOpacity]
  );

  const handleMouseLeave = useCallback(() => {
    rawRotateX.set(0);
    rawRotateY.set(0);
    rawGlareOpacity.set(0);
  }, [rawRotateX, rawRotateY, rawGlareOpacity]);

  if (prefersReducedMotion) {
    return (
      <div onClick={onClick} className={`card-3d-rim ${className}`}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, rotateX: 1.8 }}
      animate={{ opacity: 1, y: 0, rotateX: 0 }}
      transition={{
        duration: 0.42,
        delay,
        ease: [0.22, 1, 0.36, 1],
      }}
      whileHover={
        canTilt
          ? {
              y: -3,
              scale: 1.005,
              transition: { type: 'spring', stiffness: 210, damping: 22 },
            }
          : undefined
      }
      whileTap={
        onClick
          ? {
              scale: 0.988,
              y: 0,
              transition: { type: 'spring', stiffness: 320, damping: 24 },
            }
          : undefined
      }
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={onClick}
      style={
        canTilt
          ? {
              rotateX,
              rotateY,
              transformPerspective: 1150,
              transformStyle: 'preserve-3d',
            }
          : { transformPerspective: 1150 }
      }
      className={`relative card-3d-rim will-change-transform ${className}`}
    >
      {/* Dynamic cursor-tracked 3D specular sheen */}
      {canTilt && (
        <motion.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit] overflow-hidden z-10"
          style={{
            background: glareBackground,
            opacity: glareOpacity,
          }}
        />
      )}
      <div className="relative z-[1] h-full">{children}</div>
    </motion.div>
  );
}
