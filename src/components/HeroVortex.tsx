"use client";
import { useEffect, useRef } from "react";

/**
 * A hyperboloid vortex of fine silver strands: wide at the top, twisting through a
 * waist behind the headline, flaring into a spiral floor. Six brighter strands are
 * the six specialists; particles ride them toward the exit.
 * Canvas 2D, additive blending, DPR-capped; ~30fps and fewer strands on small screens;
 * paused offscreen or in background tabs; a single static frame for reduced motion.
 */
export function HeroVortex() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = window.matchMedia("(pointer: fine)").matches;
    let W = 0, H = 0, small = false, raf = 0, running = false, visible = true, last = 0;
    let N = 170, SEG = 46;
    const pointer = { x: 0, tx: 0 };
    type P = { strand: number; s: number; v: number };
    let particles: P[] = [];

    function resize() {
      const r = canvas.getBoundingClientRect();
      W = r.width; H = r.height; small = W < 720;
      const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      N = small ? 80 : 170; SEG = small ? 34 : 46;
      particles = Array.from({ length: small ? 70 : 180 }, (_, i) => ({ strand: (i * 7) % N, s: Math.random(), v: 0.0006 + Math.random() * 0.0012 }));
    }

    // geometry
    const geo = () => {
      const cx = W / 2;
      const top = -H * 0.08, bottom = H * 0.86;
      const waistS = 0.52; // fraction of height where the waist sits (behind headline/sub)
      const rw = Math.max(46, Math.min(W, 1400) * 0.055); // waist radius
      const k = 0.2;
      const tilt = 0.22; // perspective: depth pushes y
      return { cx, top, bottom, waistS, rw, k, tilt };
    };
    function pointOn(i: number, s: number, t: number, g: ReturnType<typeof geo>) {
      const rot = t * 0.00009 + pointer.x * 0.25;
      const twist = 2.6;
      const a = (i / N) * Math.PI * 2 + rot + twist * s;
      const d = (s - g.waistS) / g.k;
      const flare = s > g.waistS ? 1 + Math.pow(s - g.waistS, 2.2) * 9 : 1;
      const r = g.rw * Math.sqrt(1 + d * d) * flare;
      const x = g.cx + r * Math.cos(a);
      const z = r * Math.sin(a);
      const y = g.top + (g.bottom - g.top) * s + z * g.tilt * (0.4 + s);
      return { x, y, depth: Math.sin(a) };
    }

    function draw(t: number) {
      const g = geo();
      ctx!.clearRect(0, 0, W, H);
      ctx!.globalCompositeOperation = "lighter";
      // strands
      for (let i = 0; i < N; i++) {
        const agent = i % Math.round(N / 6) === 0;
        ctx!.beginPath();
        let backSum = 0;
        for (let j = 0; j <= SEG; j++) {
          const s = j / SEG;
          const p = pointOn(i, s, t, g);
          backSum += p.depth;
          if (j === 0) ctx!.moveTo(p.x, p.y);
          else ctx!.lineTo(p.x, p.y);
        }
        const front = 0.5 - backSum / SEG / 2; // 0 back … 1 front
        ctx!.strokeStyle = agent ? `rgba(245,240,226,${0.14 + front * 0.22})` : `rgba(214,220,230,${0.035 + front * 0.075})`;
        ctx!.lineWidth = agent ? 0.9 : 0.7;
        ctx!.stroke();
      }
      // spiral floor
      const fy = g.bottom - H * 0.03;
      const rings = small ? 16 : 30;
      for (let k = 0; k < rings; k++) {
        const u = (k + ((t * 0.00003) % 1)) / rings;
        const rx = g.rw * 2.2 + u * W * 0.75;
        const ry = rx * 0.1;
        const start = (t * 0.00012 + k * 0.7) % (Math.PI * 2);
        ctx!.beginPath();
        ctx!.ellipse(g.cx, fy + u * H * 0.05, rx, ry, 0, start, start + Math.PI * 1.55);
        ctx!.strokeStyle = `rgba(210,216,226,${(1 - u) * 0.22})`;
        ctx!.lineWidth = 0.7;
        ctx!.stroke();
      }
      // particles ride the strands toward the floor
      for (const p of particles) {
        if (!reduce) { p.s += p.v; if (p.s > 1) { p.s = 0; p.strand = Math.floor(Math.random() * N); } }
        const q = pointOn(p.strand, p.s, t, g);
        const a = 0.25 + 0.55 * (0.5 + q.depth / 2);
        ctx!.fillStyle = `rgba(240,242,246,${a})`;
        ctx!.fillRect(q.x, q.y, 1.6, 1.6);
      }
      ctx!.globalCompositeOperation = "source-over";
    }

    function frame(now: number) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (small && now - last < 33) return;
      last = now;
      pointer.x += (pointer.tx - pointer.x) * 0.04;
      draw(now);
    }
    const start = () => { if (running || reduce || !visible || document.hidden) return; running = true; raf = requestAnimationFrame(frame); };
    const stop = () => { running = false; cancelAnimationFrame(raf); };

    resize();
    draw(reduce ? 24_000 : performance.now());
    const ro = new ResizeObserver(() => { resize(); if (!running) draw(reduce ? 24_000 : performance.now()); });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); else stop(); });
    io.observe(canvas);
    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", onVis);
    const onMove = (e: PointerEvent) => { pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2; };
    if (fine && !reduce) window.addEventListener("pointermove", onMove, { passive: true });
    start();
    return () => { stop(); ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pointermove", onMove); };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="vortex" />;
}
