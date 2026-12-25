'use client';
import React from 'react';
import { motion } from 'framer-motion';

export function BackgroundBeams() {
  const paths = [
    'M-120 280 C 260 120, 620 420, 1180 180',
    'M-80 380 C 320 180, 720 460, 1280 220',
    'M-160 160 C 240 320, 680 60, 1240 300',
    'M-40 440 C 380 240, 780 340, 1320 120',
  ];

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-60">
      <svg
        className="w-full h-full"
        viewBox="0 0 1200 500"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient id="beam-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0" />
            <stop offset="50%" stopColor="#818cf8" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
          </linearGradient>
        </defs>
        {paths.map((d, i) => (
          <motion.path
            key={i}
            d={d}
            stroke="url(#beam-grad)"
            strokeWidth={i % 2 === 0 ? 1.5 : 1}
            initial={{ pathLength: 0.25, pathOffset: 0, opacity: 0.35 }}
            animate={{ pathOffset: [0, 1], opacity: [0.25, 0.7, 0.25] }}
            transition={{
              duration: 9 + i * 2,
              repeat: Infinity,
              ease: 'linear',
              delay: i * 1.1,
            }}
          />
        ))}
      </svg>
    </div>
  );
}
