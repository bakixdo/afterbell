"use client";
import GradientASCII from "./reactbits/GradientASCII";

/** AFTERBELL hero backdrop: the after-hours glow, rendered as ASCII in the brand's brass ramp. */
export function HeroField({ shape = "horizon" }: { shape?: "horizon" | "rise" | "pinch" | "eclipse" }) {
  return (
    <div className="hero3-field" aria-hidden="true">
      <GradientASCII
        colors={["#4a2f0c", "#b8893f", "#e7c886", "#fbf1d6"]}
        shape={shape}
        characters=" .:-=+*$#"
        cellSize={16}
        density={0.78}
        glyphOpacity={0.9}
        gradientOpacity={0.55}
        glow={0.25}
        flicker={0.18}
        softness={0.6}
        scale={1.05}
        flow={0.45}
        speed={0.6}
        grain={0.06}
        scrambleRadius={0.09}
        clickEffect="wave"
      />
    </div>
  );
}
