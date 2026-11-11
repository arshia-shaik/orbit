"use client";

import { animate, useMotionValue, useMotionValueEvent } from "motion/react";
import { useEffect, useState } from "react";

/** Animates a number from its previous value to `value` and renders it through `format`. */
export function CountUp({ value, format = (n) => String(Math.round(n)), duration = 0.9 }: {
  value: number; format?: (n: number) => string; duration?: number;
}) {
  const mv = useMotionValue(0);
  const [text, setText] = useState(() => format(0));
  useMotionValueEvent(mv, "change", (v) => setText(format(v)));
  useEffect(() => {
    const c = animate(mv, value, { duration, ease: [0.16, 1, 0.3, 1] });
    return () => c.stop();
  }, [mv, value, duration]);
  return <span className="countup">{text}</span>;
}
