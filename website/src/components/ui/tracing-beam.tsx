'use client';
import React, { useRef } from 'react';
import { motion, useScroll, useSpring, useTransform } from 'framer-motion';
import { cn } from '@/lib/utils';

export function TracingBeam({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start 75%', 'end 65%'],
  });
  const smoothProgress = useSpring(scrollYProgress, { stiffness: 300, damping: 38 });
  const beamHeight = useTransform(smoothProgress, [0, 1], ['0%', '100%']);

  return (
    <div ref={ref} className={cn('relative w-full max-w-5xl mx-auto px-4 md:px-8', className)}>
      {/* Vertical guide rail */}
      <div className="hidden md:block absolute left-8 top-4 bottom-4 w-[2px] bg-white/[0.08] rounded-full overflow-hidden">
        <motion.div
          style={{ height: beamHeight }}
          className="w-full rounded-full bg-gradient-to-b from-indigo-400 via-violet-400 to-emerald-400 shadow-[0_0_16px_rgba(99,102,241,0.8)]"
        />
      </div>
      <div className="md:pl-14">{children}</div>
    </div>
  );
}
