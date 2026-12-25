'use client';
import React from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

export function BentoGrid({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 md:grid-cols-3 gap-4 max-w-6xl mx-auto',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function BentoGridItem({
  className,
  title,
  description,
  icon,
  bgImage,
  badge,
}: {
  className?: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  bgImage?: string;
  badge?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        'group relative overflow-hidden rounded-2xl border border-white/[0.09] bg-[#111115] p-6 flex flex-col justify-between min-h-[220px] transition-colors hover:border-indigo-400/40',
        className,
      )}
    >
      {bgImage && (
        <>
          <img
            src={bgImage}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-30 group-hover:opacity-45 group-hover:scale-105 transition-all duration-700"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0d0d11] via-[#0d0d11]/75 to-[#0d0d11]/35" />
        </>
      )}

      <div className="relative z-10 flex items-center justify-between gap-3">
        <div className="w-10 h-10 rounded-xl bg-white/[0.07] border border-white/[0.1] flex items-center justify-center text-indigo-300 backdrop-blur-sm">
          {icon}
        </div>
        {badge && (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-indigo-500/15 border border-indigo-400/30 text-indigo-200">
            {badge}
          </span>
        )}
      </div>

      <div className="relative z-10 mt-8">
        <h3 className="text-lg font-semibold tracking-[-0.02em] text-zinc-100">{title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{description}</p>
      </div>
    </motion.div>
  );
}
