'use client';
import React, { useRef, useState, useEffect } from 'react';
import { useScroll, useTransform, motion, type MotionValue } from 'framer-motion';

export function ContainerScroll({
  titleComponent,
  children,
}: {
  titleComponent: string | React.ReactNode;
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start start', 'end end'],
  });
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth <= 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const scaleDimensions = () => (isMobile ? [0.96, 1] : [1.03, 1]);

  const rotate = useTransform(scrollYProgress, [0, 0.72], isMobile ? [6, 0] : [14, 0]);
  const scale = useTransform(scrollYProgress, [0, 0.72], scaleDimensions());
  const translate = useTransform(scrollYProgress, [0, 0.72], isMobile ? [0, 0] : [0, -24]);

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col items-center justify-center px-3 sm:px-6 md:px-10 pt-28 sm:pt-32 md:pt-36 pb-14 md:pb-24"
    >
      <div className="w-full max-w-7xl mx-auto relative" style={{ perspective: '1200px' }}>
        <Header translate={translate} titleComponent={titleComponent} />
        <Card rotate={rotate} scale={scale}>
          {children}
        </Card>
      </div>
    </div>
  );
}

function Header({
  translate,
  titleComponent,
}: {
  translate: MotionValue<number>;
  titleComponent: React.ReactNode;
}) {
  return (
    <motion.div style={{ translateY: translate }} className="max-w-4xl mx-auto text-center mb-10 md:mb-12">
      {titleComponent}
    </motion.div>
  );
}

function Card({
  rotate,
  scale,
  children,
}: {
  rotate: MotionValue<number>;
  scale: MotionValue<number>;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      style={{
        rotateX: rotate,
        scale,
        boxShadow:
          '0 0 #0000004d, 0 18px 40px #00000066, 0 60px 90px #00000059, 0 0 80px -20px rgba(99,102,241,0.28)',
      }}
      className="max-w-6xl mx-auto w-full rounded-[22px] md:rounded-[28px] border border-white/[0.14] bg-[#131317] p-1.5 md:p-2.5"
    >
      <div className="w-full rounded-[16px] md:rounded-[20px] overflow-hidden bg-[#0e0e12] border border-white/[0.06]">
        {children}
      </div>
    </motion.div>
  );
}
