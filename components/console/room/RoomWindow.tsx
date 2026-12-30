'use client';

import { useEffect, useRef, useState } from 'react';
import s from './room.module.css';

/*
 * The window of the room: the home page's range, with the same moving snow (public/home/splash). The loop is cut from
 * the still, so its box sits at fixed fractions of the frame. Reduced motion and Save-Data keep the still.
 */

const REV = '2'; // the revision that HeroSplash uses, so both pages share the cached files

function Snow({ theme }: { theme: 'light' | 'dark' }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.muted = true; // React does not write the attribute, and a video with sound may not start by itself
    // A hidden view has no size: only the snow of the current theme plays
    const sync = () => (document.hidden || !video.offsetWidth ? video.pause() : void video.play().catch(() => {}));
    const seen = new IntersectionObserver(sync);
    seen.observe(video);
    document.addEventListener('visibilitychange', sync);
    return () => {
      seen.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  return (
    <video
      ref={ref}
      muted
      loop
      playsInline
      disablePictureInPicture
      preload="none"
      onPlaying={(e) => (e.currentTarget.dataset.playing = '')}
    >
      <source src={`/home/splash/${theme}-crop.av1.mp4?v=${REV}`} type='video/mp4; codecs="av01.0.12M.08"' />
      <source src={`/home/splash/${theme}-crop.h264.mp4?v=${REV}`} type='video/mp4; codecs="avc1.640033"' />
    </video>
  );
}

export function RoomWindow() {
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    const choose = () => setMoving(!reduced.matches && !saveData);
    choose();
    reduced.addEventListener('change', choose);
    return () => reduced.removeEventListener('change', choose);
  }, []);
  return (
    <div aria-hidden data-room-window>
      <div className={`${s.view} ${s.dayView}`}>{moving && <Snow theme="light" />}</div>
      <div className={`${s.view} ${s.nightView}`}>{moving && <Snow theme="dark" />}</div>
      <i className={s.mullion} data-side style={{ left: '25%' }} />
      <i className={s.mullion} style={{ left: '50%' }} />
      <i className={s.mullion} data-side style={{ left: '75%' }} />
      <div className={s.shade} />
    </div>
  );
}
